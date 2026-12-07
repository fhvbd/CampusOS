import type { PomodoroHistoryRecord } from '../services/pomodoroHistory';

export function summarizeFocusDay(records: readonly PomodoroHistoryRecord[], date: string) {
  const sessions = records.filter(record => record.date === date);
  return {
    totalMinutes: sessions.reduce((total, record) => total + record.durationMinutes, 0),
    sessionCount: sessions.length,
    sessions,
  };
}
