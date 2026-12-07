import { normalizeCampusDeadline } from '../lib/campusClock';
import { FOCUS_AMBIENCE_THEMES } from '../lib/focusAmbience';
import {
  databaseTransaction, domainRecord, putDomain, STORE_NAMES,
  type Domain, type DomainValues, type RepositoryData,
} from './database';

export const LEGACY_DOMAINS = {
  user: 'campus_os_user_v1',
  courses: 'campus_os_courses_v1',
  notices: 'campus_os_notices_v1',
  tasks: 'campus_os_tasks_v1',
  settings: 'campus_os_settings_v1',
  customCategories: 'campus_os_custom_categories_v1',
  calendarOverrides: 'campus_os_month_calendar_event_overrides_v1',
  focusHistory: 'campus_os_pomodoro_history_records_v1',
  legacyFocusAggregate: 'campus_os_pomodoro_stats_v2',
  dailyFocusGoal: 'campus_os_daily_focus_goal_v1',
  equippedBadge: 'campus_os_equipped_milestone_badge_v1',
  acknowledgedMilestones: 'campus_os_acknowledged_milestones_v1',
  focusAmbience: 'campus_os_focus_ambient_bg_v1',
  focusReminder: 'campus_os_focus_reminder_enabled',
} as const satisfies Partial<Record<Domain, string>>;

export const PRIVATE_LEGACY_KEYS = {
  chat: 'campus_os_chat_v1',
  rawMessages: 'campus_os_raw_group_messages_v1',
  extractedTodos: 'campus_os_ai_extracted_todos_v1',
  rules: 'campus_os_ai_rules_v1',
  extractionStats: 'campus_os_todo_extraction_stats_v1',
} as const;

const SIMULATED_KEYS = ['campus_os_simulated_milestone_unlocks_v1', 'campus_os_focus_leaderboard_v1'] as const;
export const LEGACY_KEYS = [...Object.values(LEGACY_DOMAINS), ...Object.values(PRIVATE_LEGACY_KEYS), ...SIMULATED_KEYS];
export type LegacyKey = typeof LEGACY_KEYS[number];
const RAW_TEXT_KEYS = new Set<LegacyKey>([LEGACY_DOMAINS.equippedBadge, LEGACY_DOMAINS.focusAmbience]);
const BACKUP_TIME_KEY = 'campus_os_last_backup_requested_at_v1';

type EntryStatus = 'missing' | 'raw-text' | 'json-null' | 'empty-array' | 'valid-json' | 'invalid-json';
type SnapshotEntry = { status: EntryStatus; raw: string | null };
export interface LegacySnapshot {
  snapshotVersion: 1;
  exportedAt: string;
  origin: string;
  entries: Record<LegacyKey, SnapshotEntry>;
}

function classify(key: LegacyKey, raw: string | null): EntryStatus {
  if (raw === null) return 'missing';
  if (RAW_TEXT_KEYS.has(key)) return 'raw-text';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) return 'json-null';
    return Array.isArray(parsed) && !parsed.length ? 'empty-array' : 'valid-json';
  } catch {
    return 'invalid-json';
  }
}

export function captureLegacyStorage(storage: Pick<Storage, 'getItem'>, origin: string): LegacySnapshot {
  const entries = Object.fromEntries(LEGACY_KEYS.map(key => {
    const raw = storage.getItem(key);
    return [key, { status: classify(key, raw), raw }];
  })) as LegacySnapshot['entries'];
  return { snapshotVersion: 1, origin, exportedAt: new Date().toISOString(), entries };
}

export function downloadLegacySnapshot(snapshot: LegacySnapshot) {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `campusos-legacy-storage-${snapshot.exportedAt.replaceAll(':', '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class LegacyMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LegacyMigrationError';
  }
}

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isId = (value: unknown): value is string => isText(value) && value.trim().length > 0;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isClockTime = (value: unknown): boolean => isText(value) && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isDate = (value: unknown): value is string => isText(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) && normalizeCampusDeadline(value) === value;

function checkFields(object: JsonObject, validators: Record<string, (value: unknown) => boolean>) {
  for (const [field, accepts] of Object.entries(validators)) {
    if (object[field] !== undefined && !accepts(object[field])) throw new Error(`${field} 格式无效`);
  }
  return object;
}

function objectValue(value: unknown): JsonObject {
  if (!isObject(value)) throw new Error('应为 JSON 对象');
  return value;
}

function records(value: unknown, normalize: (row: JsonObject) => JsonObject): JsonObject[] {
  if (!Array.isArray(value)) throw new Error('应为记录数组');
  const ids = new Set<string>();
  return value.map((row, index) => {
    if (!isObject(row) || !isId(row.id)) throw new Error(`第 ${index + 1} 条记录缺少稳定 ID`);
    if (ids.has(row.id)) throw new Error(`ID「${row.id}」重复`);
    ids.add(row.id);
    try { return normalize(row); } catch (error) {
      throw new Error(`记录「${row.id}」${(error as Error).message}`);
    }
  });
}

function normalizeCompletion(row: JsonObject, warnings: string[]) {
  const { completed, is_completed, ...rest } = row;
  if (is_completed !== undefined && typeof is_completed !== 'boolean') throw new Error('的 is_completed 格式无效');
  if (is_completed === undefined && completed !== undefined && typeof completed !== 'boolean') {
    throw new Error('的 completed 格式无效');
  }
  if (typeof is_completed === 'boolean' && completed !== undefined && completed !== is_completed) {
    warnings.push(`待办「${row.id}」完成状态存在冲突，已采用 is_completed`);
  }
  return { ...rest, is_completed: is_completed ?? completed ?? false };
}

function knownDemoFocus(row: JsonObject): boolean {
  return /^hist_seed_[1-6]$/.test(String(row.id)) || (
    /^checkin_\d+$/.test(String(row.id)) && row.subject === '高等数学 (上) 课后复盘' && row.durationMinutes === 30
  );
}

export function preflightLegacyStorage(snapshot: LegacySnapshot) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const values: DomainValues = {};
  const counts: Record<string, number> = {};
  const sourceCounts: Record<string, number> = {};
  const entries: Record<string, string> = {};
  const parsed = new Map<LegacyKey, unknown>();

  function read<K extends keyof typeof LEGACY_DOMAINS>(
    domain: K, normalize: (value: unknown, raw: string) => unknown,
  ) {
    const key = LEGACY_DOMAINS[domain];
    const { raw, status } = snapshot.entries[key];
    if (raw === null || status === 'invalid-json') return;
    try {
      const value = normalize(parsed.get(key), raw);
      values[domain] = value as RepositoryData[K];
      counts[key] = Array.isArray(value) ? value.length : domain === 'calendarOverrides' && isObject(value) ? Object.keys(value).length : 1;
    } catch (error) {
      errors.push(`${key}：${(error as Error).message}`);
    }
  }

  for (const key of LEGACY_KEYS) {
    const { status, raw } = snapshot.entries[key];
    entries[key] = status;
    counts[key] = 0;
    sourceCounts[key] = 0;
    if (status === 'invalid-json') errors.push(`${key}：JSON 损坏`);
    else if (raw !== null) {
      const value: unknown = status === 'raw-text' ? raw : JSON.parse(raw);
      parsed.set(key, value);
      sourceCounts[key] = Array.isArray(value) ? value.length
        : key === LEGACY_DOMAINS.calendarOverrides && isObject(value) ? Object.keys(value).length
        : Number(value !== null);
    }
  }

  const bool = (value: unknown) => typeof value === 'boolean';
  const optionalRef = (value: unknown) => value === '' || isId(value);
  read('user', value => checkFields(objectValue(value), { student_id: isText, username: isText, xp: isNumber, level: isNumber }));
  read('settings', value => checkFields(objectValue(value), {
    theme: value => value === 'light' || value === 'dark' || value === 'paper',
    semester_start_date: value => value === '' || isDate(value),
    notification_alert: bool, sound_enabled: bool,
  }));
  read('courses', value => records(value, row => checkFields(row, {
    course_name: isText, day_of_week: value => isNumber(value) && Number.isInteger(value) && value >= 1 && value <= 7,
    weeks: value => Array.isArray(value) && value.every(Number.isInteger),
  })));
  read('notices', value => records(value, row => checkFields(row, { title: isText, is_starred: bool, is_read: bool })));
  read('tasks', value => records(value, row => {
    checkFields(row, { title: isText, deadline: value => isText(value) && (value === '' || !!normalizeCampusDeadline(value)),
      course_id: optionalRef, custom_category_id: optionalRef, parent_recurring_id: optionalRef });
    const normalized = normalizeCompletion(row, warnings);
    return row.subtasks === undefined ? normalized : {
      ...normalized, subtasks: records(row.subtasks, task => normalizeCompletion(checkFields(task, { title: isText }), warnings)),
    };
  }));
  read('customCategories', value => records(value, row => checkFields(row, { name: isText, course_id: optionalRef })));
  read('calendarOverrides', value => Object.fromEntries(Object.entries(objectValue(value)).map(([key, rawOverride]) => {
    const override = objectValue(rawOverride);
    const { id, type, originalDate, newDate } = override;
    if (!isId(id) || (type !== 'course' && type !== 'task') || !isDate(originalDate) || !isDate(newDate)) {
      throw new Error(`改期「${key}」的 ID、类型或日期无效`);
    }
    return [key, checkFields(override, { title: isText, movedAt: isText })];
  })));
  read('focusHistory', value => records(value, row => {
    if (!isDate(row.date) || !isClockTime(row.time) || !isText(row.subject) || !isNumber(row.durationMinutes) || row.durationMinutes <= 0) {
      throw new Error('的专注日期、时间、科目或时长无效');
    }
    checkFields(row, { taskId: optionalRef, completedTasks: isTextList, summaryText: isText, aiEncouragement: isText,
      followUpTopics: value => Array.isArray(value) && value.every(topic => isObject(topic) &&
        isText(topic.title) && isText(topic.difficulty) && isText(topic.actionQuery)) });
    return { completedTasks: [], followUpTopics: [], summaryText: '', aiEncouragement: '', ...row };
  }).filter(row => {
    if (!knownDemoFocus(row)) return true;
    warnings.push(`已排除演示专注记录「${row.id}」`);
    return false;
  }));
  read('legacyFocusAggregate', (value, raw) => {
    objectValue(value);
    return raw;
  });
  read('dailyFocusGoal', value => {
    if (!isNumber(value) || !Number.isInteger(value) || value <= 0) throw new Error('每日专注目标应为正整数');
    return value;
  });
  read('equippedBadge', value => {
    if (!isId(value)) throw new Error('勋章标识无效');
    return value;
  });
  read('acknowledgedMilestones', value => {
    if (!isTextList(value)) throw new Error('勋章标识应为字符串数组');
    return value;
  });
  read('focusAmbience', value => {
    if (!isId(value)) throw new Error('音景标识无效');
    if (!FOCUS_AMBIENCE_THEMES.some(theme => theme.id === value)) warnings.push('旧音景标识无法识别，界面使用默认音景');
    return value;
  });
  read('focusReminder', value => {
    if (!bool(value)) throw new Error('提醒偏好应为布尔值');
    return value;
  });

  const courseIds = new Set(values.courses?.map(course => course.id));
  const taskIds = new Set(values.tasks?.map(task => task.id));
  const categoryIds = new Set(values.customCategories?.map(category => category.id));
  function reference(owner: string, target: string | undefined, ids: Set<string>) {
    // 旧版可先删除被引用对象，保留独立记录及其原始关联字段。
    if (target && !ids.has(target)) warnings.push(`${owner} 引用了不存在的「${target}」，已保留原记录`);
  }
  for (const task of values.tasks ?? []) {
    reference(`待办「${task.id}」`, task.course_id, courseIds);
    reference(`待办「${task.id}」`, task.custom_category_id, categoryIds);
    reference(`待办「${task.id}」`, task.parent_recurring_id, taskIds);
  }
  for (const category of values.customCategories ?? []) reference(`分类「${category.id}」`, category.course_id, courseIds);
  for (const focus of values.focusHistory ?? []) reference(`专注「${focus.id}」`, focus.taskId, taskIds);
  for (const override of Object.values(values.calendarOverrides ?? {})) {
    reference('改期记录', override.id, override.type === 'course' ? courseIds : taskIds);
  }
  return { values, counts, sourceCounts, entries, warnings, errors };
}

export async function migrateLegacyStorage(
  db: IDBDatabase,
  snapshot: LegacySnapshot,
  currentStorage?: Pick<Storage, 'getItem'>,
): Promise<'migrated' | 'already-migrated'> {
  const plan = preflightLegacyStorage(snapshot);
  return databaseTransaction(db, STORE_NAMES, 'readwrite', async tx => {
    if (await domainRecord(tx, 'legacyMigration')) return 'already-migrated';
    if (plan.errors.length) throw new LegacyMigrationError(plan.errors.join('\n'));
    const backupTime = currentStorage?.getItem(BACKUP_TIME_KEY);
    if (backupTime && Number.isFinite(Date.parse(backupTime))) plan.values.backupTime = backupTime;
    const domains = Object.keys(plan.values) as Domain[];
    for (const key of domains) {
      if (await domainRecord(tx, key)) throw new LegacyMigrationError(`仓库「${key}」已有数据，请先导出核对`);
      await putDomain(tx, key, plan.values[key]!, 1);
    }
    // 同一事务内逐域回读，核对数量并覆盖完成标记、收藏、改期与历史字段。
    for (const key of domains) {
      const stored = await domainRecord(tx, key);
      if (JSON.stringify(stored?.value) !== JSON.stringify(plan.values[key])) {
        throw new LegacyMigrationError(`仓库「${key}」回读核对失败`);
      }
    }
    if (currentStorage && LEGACY_KEYS.some(key => currentStorage.getItem(key) !== snapshot.entries[key].raw)) {
      throw new LegacyMigrationError('迁移期间旧存储发生变化，请关闭旧版标签页后重新导出并迁移');
    }
    await putDomain(tx, 'legacyMigration', {
      completedAt: new Date().toISOString(), origin: snapshot.origin,
      counts: plan.counts, sourceCounts: plan.sourceCounts, entries: plan.entries, warnings: plan.warnings,
    }, 1);
    return 'migrated';
  });
}
