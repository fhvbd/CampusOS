import type { CalendarEventOverride } from '../storage/database';
import { repository, RepositoryConflictError } from '../storage/repository';
import type { Course } from '../types';
import { addCampusDays, campusWeekday, getSemesterWeek, normalizeCampusDeadline } from './campusClock';

type Overrides = Record<string, CalendarEventOverride>;
export const NO_CALENDAR_OVERRIDES: Overrides = {};

export interface CourseOccurrence {
  course: Course;
  originalDate: string;
  date: string;
}

export const courseOccurrenceKey = (courseId: string, date: string) => `lesson_${courseId}_${date}`;

export function coursesOnDate(courses: Course[], overrides: Overrides, semesterStart: string, date: string): CourseOccurrence[] {
  const week = getSemesterWeek(semesterStart, date)?.week;
  const day = campusWeekday(date);
  const regular = courses.filter(course => week && course.day_of_week === day && course.weeks.includes(week)
    && !overrides[courseOccurrenceKey(course.id, date)])
    .map(course => ({ course, originalDate: date, date }));
  const moved = Object.values(overrides).flatMap(move => {
    if (!move.occurrence || move.newDate !== date) return [];
    const course = courses.find(item => item.id === move.id);
    return course ? [{ course, originalDate: move.originalDate, date }] : [];
  });
  return [...regular, ...moved].sort((a, b) => a.course.start_period - b.course.start_period);
}

export function coursesInWeek(courses: Course[], overrides: Overrides, semesterStart: string, week: number): CourseOccurrence[] {
  if (week < 1) return [];
  // 未设学期起始日时保留按周次浏览原始课表的能力。
  if (!semesterStart) return courses.filter(course => course.weeks.includes(week))
    .map(course => ({ course, originalDate: '', date: '' }));
  const monday = addCampusDays(semesterStart, (week - 1) * 7 - (campusWeekday(semesterStart) - 1));
  return Array.from({ length: 7 }, (_, index) => coursesOnDate(courses, overrides, semesterStart, addCampusDays(monday, index))).flat();
}

export function moveCourseOccurrence(courseId: string, originalDate: string, targetDate: string, expectedDate: string) {
  return repository.transact(['courses', 'settings', 'calendarOverrides'], current => {
    const course = current.courses?.find(item => item.id === courseId);
    const overrides = { ...current.calendarOverrides };
    const key = courseOccurrenceKey(courseId, originalDate);
    const existing = overrides[key];
    if (!course || (existing?.newDate ?? originalDate) !== expectedDate) throw new RepositoryConflictError();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || normalizeCampusDeadline(targetDate) !== targetDate) throw new Error('改期日期无效');
    if (!existing && !coursesOnDate([course], overrides, current.settings?.semester_start_date ?? '', originalDate)
      .some(occurrence => occurrence.originalDate === originalDate)) throw new RepositoryConflictError();
    if (targetDate === originalDate) delete overrides[key];
    else overrides[key] = { id: courseId, type: 'course', occurrence: true, title: course.course_name,
      originalDate, newDate: targetDate, movedAt: new Date().toISOString() };
    return { changes: { calendarOverrides: overrides }, result: undefined };
  });
}
