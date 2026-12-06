import { expect, test } from 'vitest';
import {
  campusDate,
  campusDeadlineTimestamp,
  campusWeekday,
  getSemesterWeek,
  isCampusDueToday,
  normalizeCampusDeadline,
} from '../../src/lib/campusClock';
import { generateNextRecurringTask } from '../../src/lib/recurringTasks';
import type { Task } from '../../src/types';

test('上海跨日、单双周与未开学', () => {
  const sunday = new Date('2026-12-05T16:05:00Z');
  const semester = '2026-08-31';
  expect(campusDate(sunday)).toBe('2026-12-06');
  expect(campusWeekday(campusDate(sunday))).toBe(7);
  expect(getSemesterWeek(semester, campusDate(sunday))).toEqual({ week: 14, parity: 'even' });
  expect(getSemesterWeek(semester, campusDate(new Date('2026-12-06T16:00:00Z'))))
    .toEqual({ week: 15, parity: 'odd' });
  expect(getSemesterWeek(semester, '2026-08-30')).toBeNull();
  expect(isCampusDueToday('2026-08-31 22:00', campusDate(sunday))).toBe(false);
  expect(isCampusDueToday('2026-12-05T16:00:00Z', campusDate(sunday))).toBe(true);
});

test('24:00 归到次日零点，仅日期使用当天最后一刻', () => {
  expect(normalizeCampusDeadline('2026-09-25 24:00')).toBe('2026-09-26 00:00');
  expect(campusDeadlineTimestamp('2026-09-25 24:00')).toBe(Date.parse('2026-09-25T16:00:00Z'));
  expect(normalizeCampusDeadline('2026-09-25')).toBe('2026-09-25');
  expect(campusDeadlineTimestamp('2026-09-25')).toBe(Date.parse('2026-09-25T15:59:59.999Z'));
  expect(normalizeCampusDeadline('2026-02-29 18:00')).toBeNull();
  expect(normalizeCampusDeadline('2026-09-25 24:01')).toBeNull();
});

test.each([
  ['2026-01-31', '2026-02-28', '2026-03-31'],
  ['2028-01-31 18:30', '2028-02-29 18:30', '2028-03-31 18:30'],
])('月周期从 %s 在短月取末日，之后回到原定日', (deadline, february, march) => {
  const original: Task = {
    id: 'monthly', title: '月度作业', description: '', category: 'homework', priority: 'medium',
    is_completed: true, created_at: '2026-01-01', deadline, is_recurring: true, recurrence_pattern: 'monthly',
  };
  const next = generateNextRecurringTask(original);
  expect(next?.deadline).toBe(february);
  expect(next && generateNextRecurringTask(next)?.deadline).toBe(march);
});
