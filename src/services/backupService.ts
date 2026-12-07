import { repository } from '../storage/repository';
import { SCHEMA_VERSION, type DomainValues, type DomainWrites, type RepositoryData } from '../storage/database';
import { captureLegacyStorage, LEGACY_DOMAINS, preflightLegacyStorage, PRIVATE_LEGACY_KEYS } from '../storage/legacyMigration';
import { normalizeCampusDeadline } from '../lib/campusClock';
import { recordBackupDownloadRequest } from '../lib/localStorageStatus';

export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;

export const BACKUP_DOMAINS = {
  user: '个人资料', settings: '设置', courses: '课程', tasks: '待办', notices: '通知',
  customCategories: '自定义分类', calendarOverrides: '改期', focusHistory: '专注历史',
  dailyFocusGoal: '每日专注目标', goalAdjustments: '专注目标调整', equippedBadge: '佩戴的勋章',
  acknowledgedMilestones: '已确认的里程碑', focusAmbience: '专注音景', focusReminder: '专注提醒',
  legacyFocusAggregate: '旧版专注汇总留档',
} as const;

export const PRIVATE_BACKUP_LABELS = {
  chat: 'AI 聊天', rawMessages: '群消息原文', extractedTodos: '提取的待办', rules: '提取规则', extractionStats: '提取统计',
} satisfies Record<keyof typeof PRIVATE_LEGACY_KEYS, string>;

type PublicDomain = keyof typeof BACKUP_DOMAINS;
type PrivateItem = keyof typeof PRIVATE_LEGACY_KEYS;
export type PrivateBackupData = Partial<Record<typeof PRIVATE_LEGACY_KEYS[PrivateItem], string | null>>;
type BackupData = { [K in PublicDomain]: RepositoryData[K] | null };

export interface BackupV2 {
  schemaVersion: typeof SCHEMA_VERSION;
  backupVersion: '2.0.0';
  exportedAt: string;
  domains: PublicDomain[];
  counts: Record<PublicDomain, number>;
  privateItems: PrivateItem[];
  privateCounts: Partial<Record<PrivateItem, number>>;
  data: BackupData;
  privateData: PrivateBackupData;
}

const PUBLIC_DOMAINS = Object.keys(BACKUP_DOMAINS) as PublicDomain[];
const PRIVATE_ITEMS = Object.keys(PRIVATE_LEGACY_KEYS) as PrivateItem[];
const LEGACY_BACKUP_DOMAINS = ['user', 'settings', 'courses', 'tasks', 'notices'] as const;
const LIST_DOMAINS = ['courses', 'tasks', 'notices'] as const;
const READ_DOMAINS = [...PUBLIC_DOMAINS, 'privateBackupData'] as const;
type LegacyDomain = typeof LEGACY_BACKUP_DOMAINS[number];
type LegacyBackupData = Pick<RepositoryData, LegacyDomain>;
type JsonObject = Record<string, unknown>;

interface MergeEntry {
  key: string;
  label: string;
  local?: unknown;
  incoming: unknown;
}

type BackupPreview = {
  warnings: string[];
  baseline: string;
} & ({ mode: 'merge'; data: LegacyBackupData; added: MergeEntry[]; identical: MergeEntry[]; conflicts: MergeEntry[]; missing: PublicDomain[] }
  | { mode: 'restore'; backup: BackupV2; localCounts: BackupV2['counts'] });

function object(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}应为 JSON 对象`);
  return value as JsonObject;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, entry: unknown) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b))) : entry) ?? '';
}

function count(value: unknown, domain?: string): number {
  if (value == null) return 0;
  if (Array.isArray(value)) return value.length;
  if (domain === 'calendarOverrides' || domain === 'goalAdjustments') return Object.keys(object(value, domain)).length;
  return 1;
}

function privateCount(raw: string | null) {
  if (raw === null) return 0;
  try { return count(JSON.parse(raw)); } catch { return 1; }
}

function privateData(values: DomainValues, selected: readonly PrivateItem[]): PrivateBackupData {
  return Object.fromEntries(selected.map(item => {
    const key = PRIVATE_LEGACY_KEYS[item];
    return [key, Object.hasOwn(values.privateBackupData ?? {}, key) ? values.privateBackupData?.[key] ?? null : localStorage.getItem(key)];
  }));
}

function makeBackup(values: DomainValues, selected: readonly PrivateItem[]): BackupV2 {
  const data = Object.fromEntries(PUBLIC_DOMAINS.map(key => [key, values[key] ?? null])) as BackupData;
  const privateValues = privateData(values, selected);
  return {
    schemaVersion: SCHEMA_VERSION, backupVersion: '2.0.0', exportedAt: new Date().toISOString(),
    domains: [...PUBLIC_DOMAINS], counts: Object.fromEntries(PUBLIC_DOMAINS.map(key => [key, count(data[key], key)])) as BackupV2['counts'],
    privateItems: [...selected], privateCounts: Object.fromEntries(selected.map(key => [key, privateCount(privateValues[PRIVATE_LEGACY_KEYS[key]] ?? null)])),
    data, privateData: privateValues,
  };
}

function validateDomains(data: JsonObject) {
  // 复用迁移预检的稳定 ID、类型、日期和引用校验，兼容旧库已保留的独立历史。
  const entries = new Map<string, string>();
  for (const [key, storageKey] of Object.entries(LEGACY_DOMAINS)) {
    const value = data[key];
    if (value == null) continue;
    const isText = key === 'equippedBadge' || key === 'focusAmbience' || key === 'legacyFocusAggregate';
    if (isText && typeof value !== 'string') throw new Error(`${BACKUP_DOMAINS[key as PublicDomain]}格式无效`);
    if (key === 'equippedBadge' && value === '') continue;
    entries.set(storageKey, isText ? value as string : JSON.stringify(value));
  }
  const plan = preflightLegacyStorage(captureLegacyStorage({ getItem: key => entries.get(key) ?? null }, '备份文件'));
  if (plan.errors.length) throw new Error(plan.errors.join('；'));

  const text = (value: unknown) => typeof value === 'string';
  const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
  const strings = (value: unknown) => Array.isArray(value) && value.every(text);
  const fields = (record: object, schema: Record<string, (value: unknown) => boolean>, label: string) => {
    for (const [key, accepts] of Object.entries(schema)) {
      const value = (record as JsonObject)[key];
      if (value !== undefined && !accepts(value)) throw new Error(`${label}的 ${key} 字段无效`);
    }
  };
  for (const course of plan.values.courses ?? []) fields(course, {
    teacher: text, classroom: text, building: text, color: text, credits: number, start_time: text, end_time: text,
    start_period: Number.isSafeInteger, period_count: Number.isSafeInteger, exam_date: text, exam_time: text, exam_location: text, notes: text,
  }, `课程「${course.id}」`);
  for (const notice of plan.values.notices ?? []) fields(notice, {
    category: text, source_department: text, category_name: text, publish_time: text, content: text, summary: text, deadline: text,
    tags: strings, attachments: value => Array.isArray(value) && value.every(item => item && typeof item === 'object'
      && typeof item.name === 'string' && typeof item.size === 'string' && (item.url === undefined || typeof item.url === 'string')),
  }, `通知「${notice.id}」`);
  for (const record of plan.values.focusHistory ?? []) fields(record, { efficiencyScore: number }, `专注「${record.id}」`);

  if (data.goalAdjustments != null) {
    const goals = object(data.goalAdjustments, '专注目标调整');
    if (Object.entries(goals).some(([date, value]) => !/^\d{4}-\d{2}-\d{2}$/.test(date) || normalizeCampusDeadline(date) !== date
      || typeof value !== 'number' || !Number.isFinite(value))) throw new Error('专注目标调整格式无效');
  }
  for (const task of plan.values.tasks ?? []) {
    fields(task, { created_at: text, category: text, priority: text, description: text, notes: text, tags: strings,
      estimated_hours: number, course_name: text, custom_category_name: text, recurrence_interval: number,
      recurrence_streak: number, recurrence_month_day: number, recurrence_days_of_week: value => Array.isArray(value) && value.every(Number.isSafeInteger),
      recurrence_pattern: value => ['none', 'daily', 'weekly', 'monthly'].some(pattern => pattern === value),
    }, `待办「${task.id}」`);
    if (task.source_notice_id !== undefined && (typeof task.source_notice_id !== 'string' || !task.source_notice_id.trim())) {
      throw new Error(`待办「${task.id}」的来源通知 ID 无效`);
    }
    for (const value of [task.completion_revision, task.completion_reward_xp]) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`待办「${task.id}」的完成状态格式无效`);
    }
    if (task.completed_at !== undefined && (typeof task.completed_at !== 'string' || !task.completed_at.endsWith('Z')
      || !Number.isFinite(Date.parse(task.completed_at)))) throw new Error(`待办「${task.id}」的完成时间无效`);
  }
  for (const [key, move] of Object.entries(plan.values.calendarOverrides ?? {})) {
    if (move.occurrence !== undefined && (move.occurrence !== true || move.type !== 'course' || key !== `lesson_${move.id}_${move.originalDate}`)) {
      throw new Error(`改期「${key}」的课程场次格式无效`);
    }
  }
  return plan;
}

function referenceWarnings(data: DomainValues) {
  const { warnings } = validateDomains(data);
  const notices = new Set(data.notices?.map(notice => notice.id));
  for (const task of data.tasks ?? []) {
    if (task.source_notice_id && !notices.has(task.source_notice_id)) warnings.push(`待办「${task.id}」的原通知已缺失，仍保留待办`);
  }
  return warnings;
}

function parseBackup(raw: unknown): LegacyBackupData | BackupV2 {
  const input = object(raw, '备份文件');
  const version = input.backupVersion ?? input.version;
  if (version === '1.0.0' && input.backupVersion === undefined) {
    for (const key of LEGACY_BACKUP_DOMAINS) if (input[key] == null) throw new Error(`旧备份缺少${BACKUP_DOMAINS[key]}`);
    const data = Object.fromEntries(LEGACY_BACKUP_DOMAINS.map(key => [key, input[key]]));
    return validateDomains(data).values as LegacyBackupData;
  }
  if (version !== '2.0.0') throw new Error(`不支持的备份版本 ${typeof version === 'string' ? version : '（缺失）'}`);
  if (input.schemaVersion !== SCHEMA_VERSION) throw new Error(`不支持的数据库结构版本 ${String(input.schemaVersion)}`);
  if (typeof input.exportedAt !== 'string' || !input.exportedAt.endsWith('Z') || !Number.isFinite(Date.parse(input.exportedAt))) {
    throw new Error('备份导出时刻必须为有效的 UTC 时间');
  }
  const data = object(input.data, '备份数据');
  const counts = object(input.counts, '数据域计数');
  if (!Array.isArray(input.domains) || input.domains.length !== PUBLIC_DOMAINS.length || Object.keys(data).length !== PUBLIC_DOMAINS.length
    || Object.keys(counts).length !== PUBLIC_DOMAINS.length) throw new Error('完整备份缺少数据域或包含未知数据域');
  for (const key of PUBLIC_DOMAINS) {
    if (!input.domains.includes(key) || !Object.hasOwn(data, key)) throw new Error(`完整备份缺少${BACKUP_DOMAINS[key]}`);
    if (counts[key] !== count(data[key], key)) throw new Error(`${BACKUP_DOMAINS[key]}计数不符`);
  }
  validateDomains(data);
  const items = input.privateItems;
  const privateValues = object(input.privateData, '私密数据');
  const privateCounts = object(input.privateCounts, '私密项计数');
  if (!Array.isArray(items) || new Set(items).size !== items.length || items.length !== Object.keys(privateValues).length
    || items.length !== Object.keys(privateCounts).length || items.some(item => !PRIVATE_ITEMS.includes(item))) throw new Error('私密项清单无效');
  for (const item of items as PrivateItem[]) {
    const value = privateValues[PRIVATE_LEGACY_KEYS[item]];
    if ((value !== null && typeof value !== 'string') || privateCounts[item] !== privateCount(value)) throw new Error('私密项内容或计数无效');
  }
  return input as unknown as BackupV2;
}

function mergeLegacy(current: DomainValues, incoming: LegacyBackupData, selected: ReadonlySet<string> = new Set()) {
  const changes: DomainValues = {};
  const added: MergeEntry[] = [];
  const identical: MergeEntry[] = [];
  const conflicts: MergeEntry[] = [];
  function compare(key: string, label: string, local: unknown, value: unknown) {
    const entry = { key, label, local, incoming: value };
    if (local === undefined) { added.push(entry); return true; }
    if (canonical(local) === canonical(value)) { identical.push(entry); return false; }
    conflicts.push(entry);
    return selected.has(key);
  }
  for (const key of ['user', 'settings'] as const) {
    const fields = Object.entries(incoming[key]).filter(([field, value]) => compare(`${key}:${field}`, `${BACKUP_DOMAINS[key]} · ${field}`,
      (current[key] as unknown as JsonObject | undefined)?.[field], value));
    if (fields.length) Object.assign(changes, { [key]: { ...current[key], ...Object.fromEntries(fields) } });
  }
  for (const key of LIST_DOMAINS) {
    const rows = new Map((current[key] ?? []).map(item => [item.id, item]));
    let changed = false;
    for (const item of incoming[key]) {
      const label = 'course_name' in item ? item.course_name : item.title;
      if (compare(`${key}:${item.id}`, `${BACKUP_DOMAINS[key]} · ${label || item.id}`, rows.get(item.id), item)) {
        rows.set(item.id, item);
        changed = true;
      }
    }
    if (changed) Object.assign(changes, { [key]: [...rows.values()] });
  }
  return { changes, added, identical, conflicts };
}

function download(backup: BackupV2, prefix: string) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  if (blob.size > MAX_BACKUP_BYTES) throw new Error('备份超过 20 MiB 上限，请取消私密项后重试');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${prefix}_${backup.exportedAt.replaceAll(':', '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const backupService = {
  create: async (includePrivate = false) => makeBackup(await repository.read(READ_DOMAINS), includePrivate ? PRIVATE_ITEMS : []),

  export: async (backup: BackupV2) => {
    download(backup, 'CampusOS_Backup');
    await recordBackupDownloadRequest(backup.exportedAt);
  },

  exportSnapshot: async (includePrivate = false) => {
    const { restoreSnapshot } = await repository.read(['restoreSnapshot']);
    if (!restoreSnapshot) throw new Error('本机还没有替换前快照');
    const file = includePrivate ? restoreSnapshot : { ...restoreSnapshot, privateItems: [], privateCounts: {}, privateData: {} };
    download(file, 'CampusOS_Before_Restore');
  },

  async preview(file: Blob): Promise<BackupPreview> {
    if (file.size > MAX_BACKUP_BYTES) throw new Error('文件超过 20 MiB 备份上限');
    let raw: unknown;
    const text = await file.text();
    try { raw = JSON.parse(text); } catch { throw new Error('备份 JSON 残缺或格式无效'); }
    const backup = parseBackup(raw);
    const current = await repository.read(READ_DOMAINS);
    if ('backupVersion' in backup) {
      const local = makeBackup(current, backup.privateItems);
      return { mode: 'restore', backup, localCounts: local.counts,
        warnings: referenceWarnings(Object.fromEntries(Object.entries(backup.data).filter(([, value]) => value !== null))),
        baseline: canonical([local.data, local.privateData]) };
    }
    const { changes, ...details } = mergeLegacy(current, backup);
    return { mode: 'merge', data: backup, ...details, missing: PUBLIC_DOMAINS.filter(key => !LEGACY_BACKUP_DOMAINS.some(domain => domain === key)),
      warnings: referenceWarnings({ ...current, ...changes }), baseline: canonical(makeBackup(current, []).data) };
  },

  async apply(preview: BackupPreview, selected: ReadonlySet<string> = new Set(), restorePrivate = false) {
    try {
      await repository.transact([...READ_DOMAINS, 'restoreSnapshot'], current => {
        if (preview.mode === 'merge') {
          if (preview.baseline !== canonical(makeBackup(current, []).data)) throw new Error('本机数据已变化，请重新选择文件生成预览');
          const { changes } = mergeLegacy(current, preview.data, selected);
          referenceWarnings({ ...current, ...changes });
          return { changes, result: undefined };
        }
        const local = makeBackup(current, preview.backup.privateItems);
        if (preview.baseline !== canonical([local.data, local.privateData])) throw new Error('本机数据已变化，请重新选择文件生成预览');
        const changes: DomainWrites = { ...preview.backup.data, restoreSnapshot: makeBackup(current, PRIVATE_ITEMS) };
        if (restorePrivate && preview.backup.privateItems.length) {
          changes.privateBackupData = { ...current.privateBackupData, ...preview.backup.privateData };
        }
        return { changes, result: undefined };
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new Error('本机存储配额不足，导入已回滚');
      throw error;
    }
  },
};
