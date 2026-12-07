import {
  databaseTransaction, domainRecord, openCampusDatabase, putDomain, readDatabase, DOMAIN_STORES,
  type DatabaseRecords, type Domain, type DomainValues, type DomainWrites, type RepositoryData,
} from './database';
import {
  captureLegacyStorage, LEGACY_KEYS, migrateLegacyStorage, preflightLegacyStorage,
  type LegacySnapshot, type PRIVATE_LEGACY_KEYS,
} from './legacyMigration';

export const REPOSITORY_STATUS_EVENT = 'campusos:local-storage-status';
export const MIGRATION_SIGNAL_KEY = 'campusos:indexeddb-v1-migrated';

type PrivateKey = typeof PRIVATE_LEGACY_KEYS[keyof typeof PRIVATE_LEGACY_KEYS];
type EditableDomain = Exclude<Domain, 'legacyMigration'>;

function valuesOf(records: DatabaseRecords) {
  return Object.fromEntries(Object.entries(records).map(([key, record]) => [key, record?.value ?? undefined])) as DomainValues;
}

export class RepositoryConflictError extends Error {
  constructor() {
    super('该记录已在其他标签页修改。请保留当前草稿，重新读取后再保存。');
    this.name = 'RepositoryConflictError';
  }
}

export class CampusRepository {
  private db?: IDBDatabase;
  private opening?: Promise<IDBDatabase>;
  private records: DatabaseRecords = {};
  private fallback: DomainValues = {};
  private listeners = new Set<() => void>();
  private privateDrafts = new Map<PrivateKey, unknown>();
  private channel?: BroadcastChannel;
  private ready = false;
  private writeError: string | undefined;

  private async connection(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    this.opening ??= openCampusDatabase();
    try {
      this.db = await this.opening;
      return this.db;
    } finally {
      this.opening = undefined;
    }
  }

  async hasMigrated() {
    const db = await this.connection();
    return databaseTransaction(db, ['metadata'], 'readonly', async tx => !!await domainRecord(tx, 'legacyMigration'));
  }

  async initialize(snapshot?: LegacySnapshot) {
    const db = await this.connection();
    if (!await this.hasMigrated()) {
      const storage = window.localStorage;
      const source = snapshot ?? captureLegacyStorage(storage, window.location.origin);
      const outcome = await migrateLegacyStorage(db, source, storage);
      if (outcome === 'migrated' && Object.values(source.entries).some(entry => entry.raw !== null)) {
        // 通知同源标签页重新检查迁移标记。迁移成功与否以数据库事务为准。
        try { storage.setItem(MIGRATION_SIGNAL_KEY, '1'); } catch { /* 通知失败不影响已提交事务。 */ }
      }
    }
    this.remember(await readDatabase(db));
    this.fallback = {};
    this.ready = true;
    this.writeError = undefined;
    if (!this.channel && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('campusos-repository');
      this.channel.onmessage = () => { void this.refresh().catch(error => this.reportError(error)); };
      this.channel.postMessage('ready');
      window.addEventListener('storage', this.onLegacyChange);
      window.addEventListener('focus', this.onTabFocus);
    }
    this.notify();
  }

  async enterReadOnly(snapshot: LegacySnapshot) {
    if (this.ready || await this.hasMigrated()) return false;
    this.fallback = preflightLegacyStorage(snapshot).values;
    this.notify();
    return true;
  }

  get<K extends Domain>(key: K): RepositoryData[K] | undefined {
    return this.records[key]?.value ?? this.fallback[key];
  }

  revision(key: Domain): number {
    return this.records[key]?.revision ?? 0;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  status() {
    return { ready: this.ready && !this.writeError, backupTime: this.get('backupTime') ?? null, error: this.writeError };
  }

  async refresh() {
    if (!this.ready) return;
    const records = await readDatabase(await this.connection());
    if (this.remember(records)) this.notify();
  }

  async read(domains: readonly Domain[]): Promise<DomainValues> {
    if (!this.ready) throw new Error('本机数据库尚未就绪');
    const stores = [...new Set(domains.map(key => DOMAIN_STORES[key]))];
    return databaseTransaction(await this.connection(), stores, 'readonly', async tx =>
      valuesOf(Object.fromEntries(await Promise.all(domains.map(async key => [key, await domainRecord(tx, key)])))));
  }

  async set<K extends EditableDomain>(key: K, value: RepositoryData[K]): Promise<RepositoryData[K]> {
    return this.update(key, () => value);
  }

  async update<K extends EditableDomain>(key: K, change: (value: RepositoryData[K] | undefined) => RepositoryData[K]) {
    return this.transact<RepositoryData[K]>([key], values => {
      const value = change(values[key]);
      return { changes: { [key]: value }, result: value };
    });
  }

  async transact<T>(
    domains: readonly EditableDomain[],
    edit: (values: DomainValues, current: DatabaseRecords) => { changes: DomainWrites; result: T },
  ): Promise<T> {
    try {
      if (!this.ready) throw new Error('本机数据处于只读状态，请完成迁移后再保存');
      const db = await this.connection();
      const stores = [...new Set(domains.map(key => DOMAIN_STORES[key]))];
      const { result, written, current } = await databaseTransaction(db, stores, 'readwrite', async tx => {
        const current: DatabaseRecords = Object.fromEntries(await Promise.all(domains.map(async key => [key, await domainRecord(tx, key)])));
        const { changes, result } = edit(valuesOf(current), current);
        const written: DatabaseRecords = Object.fromEntries(await Promise.all(domains.filter(key => changes[key] !== undefined).map(async key => {
          const revision = (current[key]?.revision ?? 0) + 1;
          await putDomain(tx, key, changes[key] ?? null, revision);
          return [key, { key, value: changes[key], revision }];
        })));
        return { written, result, current };
      });
      this.remember(Object.fromEntries(Object.entries({ ...current, ...written }).filter(([, record]) => record)));
      this.writeError = undefined;
      this.notify();
      if (Object.keys(written).length) this.channel?.postMessage('changed');
      return result;
    } catch (error) {
      this.reportError(error);
      throw error;
    }
  }

  readPrivate<T>(key: PrivateKey, fallback: T): T {
    if (this.privateDrafts.has(key)) return this.privateDrafts.get(key) as T;
    try {
      const imported = this.get('privateBackupData');
      const raw = imported && Object.hasOwn(imported, key) ? imported[key] ?? null : window.localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw) ?? fallback;
    } catch {
      return fallback;
    }
  }

  // 暂缓模块的操作仅作用于本页草稿，迁移清单中的私密原件继续保留在原址。
  setPrivateDraft<T>(key: PrivateKey, value: T) {
    this.privateDrafts.set(key, value);
  }

  private remember(incoming: DatabaseRecords) {
    const newer = Object.entries(incoming).filter(([key, record]) => record.revision > this.revision(key as Domain));
    if (!newer.length) return false;
    if (newer.some(([key]) => key === 'privateBackupData')) this.privateDrafts.clear();
    this.records = { ...this.records, ...Object.fromEntries(newer) };
    return true;
  }

  private notify() {
    this.listeners.forEach(listener => listener());
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(REPOSITORY_STATUS_EVENT));
  }

  private reportError(error: unknown) {
    this.writeError = error instanceof RepositoryConflictError ? error.message : '本机存储写入或读取失败，请检查存储设置和剩余空间后重试';
    this.notify();
  }

  private onTabFocus = () => { void this.refresh().catch(error => this.reportError(error)); };
  private onLegacyChange = (event: StorageEvent) => {
    if (LEGACY_KEYS.includes(event.key as typeof LEGACY_KEYS[number])) {
      this.writeError = '旧版标签页修改了原址数据，请关闭旧版后在原址导出确认。';
      this.notify();
    }
  };
}

export const repository = new CampusRepository();
