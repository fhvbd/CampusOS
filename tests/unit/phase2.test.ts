import { expect, test } from 'vitest';
import { generateNextRecurringTask } from '../../src/lib/recurringTasks';
import { formatStudyMarkdown, getAggregatedStudyData } from '../../src/lib/studyExport';
import { backupService, MAX_BACKUP_BYTES } from '../../src/services/backupService';
import type { Task } from '../../src/types';

const task: Task = {
  id: 'task', title: '报告 | 待办', is_completed: true, category: 'homework', priority: 'high',
  deadline: '2026-12-07 18:00', created_at: '2026-12-07', is_recurring: true, recurrence_pattern: 'weekly',
  completion_reward_xp: 80, completion_revision: 3, completed_at: '2026-12-07T00:00:00.000Z', source_notice_id: 'notice',
};

test('T5 新一期使用稳定 ID，并清除上一期的奖励和完成状态', () => {
  const next = generateNextRecurringTask(task);
  expect(next).toEqual(generateNextRecurringTask(task));
  expect(next).toMatchObject({ id: 't_rec_next_task_1', deadline: '2026-12-14 18:00', is_completed: false, parent_recurring_id: 'task' });
  for (const key of ['completed_at', 'completion_reward_xp', 'completion_revision', 'source_notice_id']) {
    expect(next).not.toHaveProperty(key);
  }
});

test('T7 Markdown 汇总真实专注分钟、次数和关联待办，完成事项无估计专注分钟', () => {
  const record = { id: 'focus', date: '2026-12-07', time: '08:00', taskId: task.id, subject: task.title,
    durationMinutes: 25, completedTasks: [], followUpTopics: [], summaryText: '', aiEncouragement: '' };
  const { items, summary } = getAggregatedStudyData([{ ...task, estimated_hours: 7 }], 'all', [record]);
  expect(summary).toMatchObject({ totalFocusMinutes: 25, totalFocusSessions: 1, completedTasksCount: 1, totalXpGains: 80 });
  expect(items.find(item => item.type === 'task_completion')?.durationMinutes).toBe(0);
  expect(formatStudyMarkdown(items, summary)).toContain('报告 \\| 待办 | task | 25 |');
});

test('T8 超限文件在读取前被拒绝，残缺 JSON 和未知版本在访问数据库前被拒绝', async () => {
  const overLimit = Object.assign(new Blob(), { text: () => { throw new Error('读取了超限文件'); } });
  Object.defineProperty(overLimit, 'size', { value: MAX_BACKUP_BYTES + 1 });
  await expect(backupService.preview(overLimit)).rejects.toThrow('上限');
  await expect(backupService.preview(new Blob(['{"version":']))).rejects.toThrow('JSON');
  await expect(backupService.preview(new Blob(['{"backupVersion":"3.0.0"}']))).rejects.toThrow('3.0.0');
});
