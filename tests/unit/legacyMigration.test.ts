import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { captureLegacyStorage, preflightLegacyStorage } from '../../src/storage/legacyMigration';
import { summarizeFocusDay } from '../../src/storage/focusStatistics';

const tasksKey = 'campus_os_tasks_v1';
const historyKey = 'campus_os_pomodoro_history_records_v1';
const aggregateKey = 'campus_os_pomodoro_stats_v2';

function snapshot(values: Record<string, string>) {
  return captureLegacyStorage({ getItem: key => values[key] ?? null }, 'http://localhost:3000');
}

describe('1B 迁移预检', () => {
  test('快照和旧址导出脚本覆盖同一份 21 键，并保留原始格式', async () => {
    const originalScript = await readFile(new URL('../../scripts/snapshot-legacy-storage.js', import.meta.url), 'utf8');
    const keys = [...new Set(originalScript.match(/campus_os_[a-z0-9_]+/g))];
    const invalid = '{"private":';
    const result = snapshot({ [tasksKey]: ' [ ] ', campus_os_chat_v1: invalid });
    expect(keys).toHaveLength(21);
    expect(Object.keys(result.entries).sort()).toEqual(keys.sort());
    expect(result.entries[tasksKey]).toEqual({ status: 'empty-array', raw: ' [ ] ' });
    expect(result.entries[historyKey]).toEqual({ status: 'missing', raw: null });
    expect(result.entries.campus_os_chat_v1).toEqual({ status: 'invalid-json', raw: invalid });
    expect(preflightLegacyStorage(result).errors).toEqual([expect.stringContaining('campus_os_chat_v1')]);
  });

  test('优先保留布尔型 is_completed，旧字段只在新字段缺失时补入', () => {
    const result = preflightLegacyStorage(snapshot({ [tasksKey]: JSON.stringify([
      { id: 'a', title: '甲', is_completed: false, completed: true },
      { id: 'b', title: '乙', completed: true },
    ]) }));
    expect(result.errors).toEqual([]);
    expect(result.values.tasks).toEqual([
      { id: 'a', title: '甲', is_completed: false },
      { id: 'b', title: '乙', is_completed: true },
    ]);
    expect(result.warnings).toEqual([expect.stringContaining('is_completed')]);
  });

  test('重复 ID 需要修复，失效引用如实列出并保留独立待办', () => {
    const task = { id: 'a', title: '独立待办', course_id: 'deleted-course', completed: false };
    const orphan = preflightLegacyStorage(snapshot({ [tasksKey]: JSON.stringify([task]) }));
    const duplicate = preflightLegacyStorage(snapshot({ [tasksKey]: JSON.stringify([task, task]) }));
    expect(orphan.errors).toEqual([]);
    expect(orphan.warnings).toEqual([expect.stringContaining('deleted-course')]);
    expect(orphan.values.tasks?.[0].course_id).toBe('deleted-course');
    expect(duplicate.errors.some(error => error.includes('重复'))).toBe(true);
  });

  test('空库统计为零，已知演示历史与旧聚合值均不计入正式统计', () => {
    const empty = preflightLegacyStorage(snapshot({}));
    const aggregate = '{"date":"2026-10-01","totalFocusMinutes":99}';
    const record = { date: '2026-10-01', time: '09:30', subject: '自习', durationMinutes: 25 };
    const migrated = preflightLegacyStorage(snapshot({
      [historyKey]: JSON.stringify([{ ...record, id: 'hist_seed_1' }, { ...record, id: 'actual' }]),
      [aggregateKey]: aggregate,
    }));
    expect(summarizeFocusDay(empty.values.focusHistory ?? [], '2026-10-01')).toEqual({
      totalMinutes: 0, sessionCount: 0, sessions: [],
    });
    expect(migrated.errors).toEqual([]);
    expect(migrated.values.legacyFocusAggregate).toBe(aggregate);
    expect(summarizeFocusDay(migrated.values.focusHistory ?? [], '2026-10-01')).toMatchObject({
      totalMinutes: 25, sessionCount: 1, sessions: [{ id: 'actual' }],
    });
  });
});
