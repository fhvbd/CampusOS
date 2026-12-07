import type { AppSettings, Course, CustomTaskCategory, Notice, Task, UserProfile } from '../types';
import type { FocusAmbienceTheme } from '../lib/focusAmbience';
import type { PomodoroHistoryRecord } from '../services/pomodoroHistory';
import type { BackupV2, PrivateBackupData } from '../services/backupService';

export interface CalendarEventOverride {
  id: string;
  type: 'task' | 'course';
  title: string;
  originalDate: string;
  newDate: string;
  movedAt: string;
  occurrence?: true;
}

export interface RepositoryData {
  user: UserProfile;
  courses: Course[];
  notices: Notice[];
  tasks: Task[];
  settings: AppSettings;
  customCategories: CustomTaskCategory[];
  calendarOverrides: Record<string, CalendarEventOverride>;
  focusHistory: PomodoroHistoryRecord[];
  dailyFocusGoal: number;
  goalAdjustments: Record<string, number>;
  equippedBadge: string;
  acknowledgedMilestones: string[];
  focusAmbience: FocusAmbienceTheme;
  focusReminder: boolean;
  legacyFocusAggregate: string;
  backupTime: string;
  privateBackupData: PrivateBackupData;
  restoreSnapshot: BackupV2;
  legacyMigration: {
    origin: string;
    completedAt: string;
    entries: Record<string, string>;
    sourceCounts: Record<string, number>;
    counts: Record<string, number>;
    warnings: string[];
  };
}

export const DOMAIN_STORES = {
  user: 'core', courses: 'core', notices: 'core', tasks: 'core', settings: 'core',
  customCategories: 'extended', calendarOverrides: 'extended', focusHistory: 'extended',
  dailyFocusGoal: 'preferences', goalAdjustments: 'preferences', equippedBadge: 'preferences',
  acknowledgedMilestones: 'preferences', focusAmbience: 'preferences', focusReminder: 'preferences',
  legacyFocusAggregate: 'metadata', backupTime: 'metadata', legacyMigration: 'metadata',
  privateBackupData: 'extended', restoreSnapshot: 'metadata',
} satisfies Record<keyof RepositoryData, string>;

export type Domain = keyof RepositoryData;
export type DomainValues = Partial<RepositoryData>;
export type DomainWrites = { [K in Domain]?: RepositoryData[K] | null };
export type StoreName = typeof DOMAIN_STORES[Domain];
export type DomainRecord<K extends Domain> = { key: K; value: RepositoryData[K] | null; revision: number };
export type DatabaseRecords = { [K in Domain]?: DomainRecord<K> };

export const DATABASE_NAME = 'campusos';
export const SCHEMA_VERSION = 1;
export const STORE_NAMES = [...new Set(Object.values(DOMAIN_STORES))];

export function openCampusDatabase(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE_NAME, SCHEMA_VERSION);
    let blocked = false;
    request.onupgradeneeded = () => {
      for (const name of STORE_NAMES) request.result.createObjectStore(name, { keyPath: 'key' });
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('数据库被其他标签页占用，请关闭其他标签页后重试'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function databaseTransaction<T>(
  db: IDBDatabase,
  stores: readonly StoreName[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const tx = db.transaction([...stores], mode);
  const completed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('事务已中止', 'AbortError'));
  });
  // 请求失败和事务中止可能先后到达，始终等待事务进入最终状态。
  try {
    const [result] = await Promise.all([run(tx), completed]);
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* 事务已结束。 */ }
    await completed.catch(() => undefined);
    throw error;
  }
}

export function domainRecord<K extends Domain>(tx: IDBTransaction, key: K): Promise<DomainRecord<K> | undefined> {
  return requestResult(tx.objectStore(DOMAIN_STORES[key]).get(key));
}

export function putDomain<K extends Domain>(tx: IDBTransaction, key: K, value: RepositoryData[K] | null, revision: number) {
  return requestResult(tx.objectStore(DOMAIN_STORES[key]).put({ key, value, revision }));
}

export async function readDatabase(db: IDBDatabase): Promise<DatabaseRecords> {
  return databaseTransaction(db, STORE_NAMES, 'readonly', async tx => {
    const records: DomainRecord<Domain>[][] = await Promise.all(
      STORE_NAMES.map(name => requestResult(tx.objectStore(name).getAll())),
    );
    return Object.fromEntries(records.flat().map(record => [record.key, record]));
  });
}
