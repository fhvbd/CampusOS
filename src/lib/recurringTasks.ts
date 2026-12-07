import { Task, RecurrenceFrequency } from '../types';
import { addCampusDays, addCampusMonths, campusDate, campusWeekday, normalizeCampusDeadline } from './campusClock';

export function calculateNextDeadline(
  currentDeadline: string,
  pattern: RecurrenceFrequency = 'daily',
  interval = 1,
  daysOfWeek?: number[],
  monthDay?: number,
): string {
  const normalized = normalizeCampusDeadline(currentDeadline) ?? campusDate();
  const [date, time] = normalized.split(' ');
  const step = Number.isFinite(interval) ? Math.max(1, Math.trunc(interval)) : 1;
  let nextDate = date;

  if (pattern === 'daily') {
    const weekday = campusWeekday(date);
    const distances = daysOfWeek?.filter(day => Number.isInteger(day) && day >= 1 && day <= 7)
      .map(day => (day - weekday + 6) % 7 + 1);
    nextDate = addCampusDays(date, distances?.length ? Math.min(...distances) : step);
  } else if (pattern === 'weekly') {
    nextDate = addCampusDays(date, step * 7);
  } else if (pattern === 'monthly') {
    nextDate = addCampusMonths(date, step, monthDay);
  }

  return time ? nextDate + ' ' + time : nextDate;
}

/**
 * 创建下期任务，并保留原定的每月截止日。
 */
export function generateNextRecurringTask(completedTask: Task): Task | null {
  if (!completedTask.is_recurring || !completedTask.recurrence_pattern || completedTask.recurrence_pattern === 'none') {
    return null;
  }

  const isMonthly = completedTask.recurrence_pattern === 'monthly';
  const originalDate = normalizeCampusDeadline(completedTask.deadline) ?? campusDate();
  const savedDay = completedTask.recurrence_month_day;
  const monthDay = isMonthly
    ? (savedDay && Number.isInteger(savedDay) && savedDay >= 1 && savedDay <= 31 ? savedDay : Number(originalDate.slice(8, 10)))
    : undefined;
  const nextDeadline = calculateNextDeadline(
    completedTask.deadline,
    completedTask.recurrence_pattern,
    completedTask.recurrence_interval || 1,
    completedTask.recurrence_days_of_week,
    monthDay,
  );

  const nextStreak = (completedTask.recurrence_streak || 0) + 1;

  const { completion_revision, completion_reward_xp, completed_at, source_notice_id, ...template } = completedTask;
  const nextTask: Task = {
    ...template,
    id: `t_rec_next_${completedTask.parent_recurring_id || completedTask.id}_${nextStreak}`,
    deadline: nextDeadline,
    is_completed: false,
    completed: false,
    created_at: campusDate(),
    parent_recurring_id: completedTask.parent_recurring_id || completedTask.id,
    recurrence_streak: nextStreak,
    recurrence_month_day: monthDay,
  };

  return nextTask;
}

/**
 * Returns user-facing label and styling for recurrence frequency
 */
export function getRecurrenceLabel(
  pattern?: RecurrenceFrequency,
  interval: number = 1
): {
  label: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
} {
  switch (pattern) {
    case 'daily':
      return {
        label: interval > 1 ? `每 ${interval} 天` : '每天循环',
        badgeBg: 'bg-teal-500/10',
        badgeText: 'text-teal-700',
        badgeBorder: 'border-teal-500/25',
      };
    case 'weekly':
      return {
        label: interval > 1 ? `每 ${interval} 周` : '每周循环',
        badgeBg: 'bg-indigo-500/10',
        badgeText: 'text-indigo-700',
        badgeBorder: 'border-indigo-500/25',
      };
    case 'monthly':
      return {
        label: interval > 1 ? `每 ${interval} 月` : '每月循环',
        badgeBg: 'bg-purple-500/10',
        badgeText: 'text-purple-700',
        badgeBorder: 'border-purple-500/25',
      };
    default:
      return {
        label: '单次任务',
        badgeBg: 'bg-slate-500/10',
        badgeText: 'text-slate-600',
        badgeBorder: 'border-slate-500/20',
      };
  }
}
