import { campusDate, campusTime } from '../lib/campusClock';
import { SessionSummaryData } from './sessionSummaryAI';
import { checkAndEmitNewlyUnlockedMilestones } from '../lib/focusMilestones';
import { repository } from '../storage/repository';

export interface PomodoroHistoryRecord {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  subject: string;
  durationMinutes: number;
  completedTasks: string[];
  summaryText: string;
  followUpTopics: { title: string; difficulty: string; actionQuery: string }[];
  aiEncouragement: string;
  efficiencyScore?: number; // 0-100 score
  taskId?: string;
}

// Calculate or retrieve focus efficiency score for a record
export function getRecordEfficiencyScore(record: PomodoroHistoryRecord): number {
  if (typeof record.efficiencyScore === 'number' && record.efficiencyScore > 0) {
    return Math.min(100, Math.max(0, Math.round(record.efficiencyScore)));
  }
  const base = 82;
  const taskBonus = Math.min(12, (record.completedTasks?.length || 0) * 6);
  const durationBonus = record.durationMinutes >= 50 ? 5 : record.durationMinutes >= 25 ? 3 : 1;
  const hash = record.id.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const variance = (hash % 5) - 2;
  return Math.min(99, Math.max(76, base + taskBonus + durationBonus + variance));
}

// Get qualitative rating label & color classes for efficiency score
export function getEfficiencyRating(score: number): {
  label: string;
  tier: 'peak' | 'high' | 'good' | 'fair';
  bgClass: string;
  textClass: string;
  borderClass: string;
} {
  if (score >= 95) {
    return {
      label: '极佳心流 (Peak)',
      tier: 'peak',
      bgClass: 'bg-emerald-500/10 text-emerald-700',
      textClass: 'text-emerald-700',
      borderClass: 'border-emerald-200/80',
    };
  }
  if (score >= 88) {
    return {
      label: '高能专注 (Optimal)',
      tier: 'high',
      bgClass: 'bg-indigo-500/10 text-indigo-700',
      textClass: 'text-indigo-700',
      borderClass: 'border-indigo-200/80',
    };
  }
  if (score >= 80) {
    return {
      label: '沉浸良好 (Good)',
      tier: 'good',
      bgClass: 'bg-purple-500/10 text-purple-700',
      textClass: 'text-purple-700',
      borderClass: 'border-purple-200/80',
    };
  }
  return {
    label: '平稳起步 (Fair)',
    tier: 'fair',
    bgClass: 'bg-amber-500/10 text-amber-700',
    textClass: 'text-amber-700',
    borderClass: 'border-amber-200/80',
  };
}

const EMPTY_HISTORY: PomodoroHistoryRecord[] = [];

export interface FocusSessionIdentity {
  id: string;
  endedAt: Date;
}

async function addRecord(record: PomodoroHistoryRecord) {
  const records = await repository.update('focusHistory', current => {
    const history = current ?? [];
    return history.some(item => item.id === record.id) ? history : [record, ...history];
  });
  // 记录已经提交，勋章提示失败仍可在下次产生新进度时重试。
  void checkAndEmitNewlyUnlockedMilestones(records).catch(() => undefined);
  return records;
}

export function createTaskFocusRecord(taskId: string, title: string, durationMinutes: number, session?: FocusSessionIdentity): PomodoroHistoryRecord {
  const now = session?.endedAt ?? new Date();
  return {
    id: session?.id ?? `hist_manual_${crypto.randomUUID()}`,
    date: campusDate(now),
    time: campusTime(now),
    subject: title,
    durationMinutes,
    completedTasks: [title],
    summaryText: `在待办详情中完成 ${durationMinutes} 分钟专注投入。`,
    followUpTopics: [],
    aiEncouragement: '',
    taskId,
  };
}

export const PomodoroHistoryService = {
  getHistory: () => repository.get('focusHistory') ?? EMPTY_HISTORY,

  addRecordFromSummary: (summary: SessionSummaryData, now = new Date(), taskId?: string) => {
    const completedTasks = summary.tasksRecap.completedTasks ?? [];
    return addRecord({
      id: summary.id || `hist_${crypto.randomUUID()}`,
      date: campusDate(now),
      time: campusTime(now),
      subject: summary.subject,
      durationMinutes: summary.durationMinutes,
      completedTasks,
      summaryText: summary.tasksRecap.summaryText,
      followUpTopics: summary.followUpTopics ?? [],
      aiEncouragement: summary.aiEncouragement,
      taskId,
      efficiencyScore: Math.min(99, 85 + completedTasks.length * 5 + (summary.durationMinutes >= 45 ? 5 : 2)),
    });
  },

  clearHistory: () => repository.set('focusHistory', []),

  calculateStats: (records: PomodoroHistoryRecord[]) => {
    const totalMinutes = records.reduce((acc, r) => acc + (r.durationMinutes || 0), 0);
    const totalHours = (totalMinutes / 60).toFixed(1);
    const totalSessions = records.length;
    const avgDuration = totalSessions > 0 ? Math.round(totalMinutes / totalSessions) : 0;

    // Calculate daily totals for last 7 days
    const dailyMap: Record<string, number> = {};
    const subjectMap: Record<string, number> = {};

    records.forEach(r => {
      dailyMap[r.date] = (dailyMap[r.date] || 0) + (r.durationMinutes || 0);
      subjectMap[r.subject] = (subjectMap[r.subject] || 0) + (r.durationMinutes || 0);
    });

    // Subject breakdown sorted by duration
    const subjectBreakdown = Object.entries(subjectMap)
      .map(([name, mins]) => ({ name, minutes: mins, hours: +(mins / 60).toFixed(1) }))
      .sort((a, b) => b.minutes - a.minutes);

    return {
      totalMinutes,
      totalHours,
      totalSessions,
      avgDuration,
      subjectBreakdown,
      uniqueDays: Object.keys(dailyMap).length,
    };
  },
};
