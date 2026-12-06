import { expect, test } from 'vitest';
import { calculateNextDeadline } from '../../src/lib/recurringTasks';

test('每周循环跨年时保留截止时间', () => {
  expect(calculateNextDeadline('2026-12-27 18:30', 'weekly')).toBe('2027-01-03 18:30');
});
