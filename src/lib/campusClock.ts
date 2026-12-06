export const CAMPUS_TIME_ZONE = 'Asia/Shanghai';

const DAY_MS = 86_400_000;
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CAMPUS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: CAMPUS_TIME_ZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const offsetFormatter = new Intl.DateTimeFormat('en-US', { timeZone: CAMPUS_TIME_ZONE, timeZoneName: 'longOffset' });
const localDeadlinePattern = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?)?$/;
const absoluteDeadlinePattern = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

export function utcDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

export function campusDate(instant: Date = new Date()): string {
  const parts = dateFormatter.formatToParts(instant);
  return ['year', 'month', 'day'].map(type =>
    parts.find(part => part.type === type)!.value.padStart(type === 'year' ? 4 : 2, '0'),
  ).join('-');
}

export function campusTime(instant: Date = new Date(), includeSeconds = false): string {
  const time = timeFormatter.format(instant);
  return includeSeconds ? time : time.slice(0, 5);
}

// 用 UTC 字段承载已确定的校园日历日期，便于跨月计算且不受设备夏令时影响。
export function campusCalendarDate(instant: Date = new Date()): Date {
  return new Date(`${campusDate(instant)}T00:00:00Z`);
}

function parseCalendarDate(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && utcDate(new Date(timestamp)) === date ? timestamp : NaN;
}

export function addCampusDays(date: string, days: number): string {
  return utcDate(new Date(parseCalendarDate(date) + days * DAY_MS));
}

export function addCampusMonths(date: string, months: number, day = Number(date.slice(8, 10))): string {
  const target = new Date(parseCalendarDate(date));
  target.setUTCMonth(target.getUTCMonth() + months, 1);
  const lastDay = new Date(target);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  target.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return utcDate(target);
}

export function campusWeekday(date: string = campusDate()): number {
  const day = new Date(parseCalendarDate(date)).getUTCDay();
  return day === 0 ? 7 : day;
}

export function getSemesterWeek(startDate: string, date: string = campusDate()): { week: number; parity: 'odd' | 'even' } | null {
  const start = parseCalendarDate(startDate);
  const target = parseCalendarDate(date);
  if (!Number.isFinite(start) || !Number.isFinite(target) || target < start) return null;
  const firstMonday = start - (campusWeekday(startDate) - 1) * DAY_MS;
  const week = Math.floor((target - firstMonday) / (7 * DAY_MS)) + 1;
  return { week, parity: week % 2 === 0 ? 'even' : 'odd' };
}

function offsetAt(timestamp: number): string {
  const offset = offsetFormatter.formatToParts(timestamp).find(part => part.type === 'timeZoneName')?.value;
  return offset === 'GMT' ? 'Z' : offset?.slice(3) || '+08:00';
}

export function normalizeCampusDeadline(value: string): string | null {
  const raw = value.trim();
  if (absoluteDeadlinePattern.test(raw)) {
    if (!Number.isFinite(parseCalendarDate(raw.slice(0, 10)))) return null;
    const instant = new Date(raw.replace(' ', 'T'));
    if (!Number.isFinite(instant.getTime())) return null;
    const time = timeFormatter.format(instant);
    const milliseconds = instant.getUTCMilliseconds();
    return `${campusDate(instant)} ${milliseconds || time.slice(6) !== '00' ? time : time.slice(0, 5)}${milliseconds ? `.${String(milliseconds).padStart(3, '0')}` : ''}`;
  }

  const match = localDeadlinePattern.exec(raw);
  if (!match) return null;
  const [, date, hour, minute, second, fraction] = match;
  if (!Number.isFinite(parseCalendarDate(date))) return null;
  if (hour === undefined) return date;
  if (Number(hour) > 24 || Number(minute) > 59 || Number(second ?? 0) > 59) return null;
  if (hour === '24') {
    return Number(minute) || Number(second ?? 0) || Number(fraction ?? 0) ? null : `${addCampusDays(date, 1)} 00:00`;
  }
  return `${date} ${hour}:${minute}${second ? `:${second}${fraction ?? ''}` : ''}`;
}

export function campusDeadlineTimestamp(value: string): number | null {
  const normalized = normalizeCampusDeadline(value);
  if (!normalized) return null;
  if (absoluteDeadlinePattern.test(value.trim())) return Date.parse(value.trim().replace(' ', 'T'));
  const [date, time = '23:59:59.999'] = normalized.split(' ');
  const wallTime = `${date}T${time}`;
  const offset = offsetAt(Date.parse(`${wallTime}Z`));
  const candidate = Date.parse(`${wallTime}${offset}`);
  return Date.parse(`${wallTime}${offsetAt(candidate)}`);
}

export function campusDeadlineDate(value?: string): string | undefined {
  return value ? normalizeCampusDeadline(value)?.slice(0, 10) : undefined;
}

export function isCampusDueToday(deadline?: string, today: string = campusDate()): boolean {
  return campusDeadlineDate(deadline) === today;
}
