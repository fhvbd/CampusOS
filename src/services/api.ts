import { 
  Course, 
  Notice, 
  Task, 
  UserProfile, 
  AppSettings, 
  CustomTaskCategory,
  LeaderboardStudent,
  FocusLeaderboardData
} from '../types';
import { INITIAL_USER, INITIAL_COURSES, INITIAL_NOTICES, INITIAL_TASKS, INITIAL_SETTINGS, INITIAL_CUSTOM_CATEGORIES } from '../mockData';

import { campusDate, normalizeCampusDeadline } from '../lib/campusClock';

import { repository, RepositoryConflictError } from '../storage/repository';
import { summarizeFocusDay } from '../storage/focusStatistics';
import { createTaskFocusRecord, type FocusSessionIdentity } from './pomodoroHistory';
import { checkAndEmitNewlyUnlockedMilestones } from '../lib/focusMilestones';
import { awardTaskXp, calculateLevelInfo, getTaskCompletionXp } from '../lib/levelSystem';
import { generateNextRecurringTask } from '../lib/recurringTasks';
import { detectTaskAutoTag } from '../lib/taskTags';
import type { DomainValues } from '../storage/database';

export const LOCAL_USER_DEFAULT: UserProfile = {
  student_id: '', username: '本机用户', university: '', college: '', major: '', grade: '', class_name: '',
  gpa: 0, credits_earned: 0, credits_total: 0, campus_card_balance: 0, library_books_borrowed: 0,
  dormitory_room: '', net_status: 'offline', cas_sync_status: 'error', last_sync_time: '', xp: 0, level: 1,
};

export const LOCAL_SETTINGS_DEFAULT: AppSettings = {
  ...INITIAL_SETTINGS, current_week: 0, semester_name: '', semester_start_date: '', auto_sync_cas: false,
};

function replaceItem<T extends { id: string }>(items: T[], item: T, prepend = false, original?: T) {
  const current = items.find(entry => entry.id === item.id);
  if (original && JSON.stringify(current) !== JSON.stringify(original)) throw new RepositoryConflictError();
  if (current) return items.map(entry => entry.id === item.id ? { ...entry, ...item } : entry);
  return prepend ? [item, ...items] : [...items, item];
}

const CORE_DOMAINS = ['user', 'settings', 'courses', 'tasks', 'notices'] as const;

const COURSE_DELETION_DOMAINS = ['courses', 'tasks', 'customCategories', 'calendarOverrides'] as const;

function courseDeletionImpact(current: DomainValues, id: string) {
  return {
    taskIds: (current.tasks ?? []).filter(task => task.course_id === id).map(task => task.id).sort(),
    categoryIds: (current.customCategories ?? []).filter(category => category.course_id === id).map(category => category.id).sort(),
    overrides: Object.fromEntries(Object.entries(current.calendarOverrides ?? {}).filter(([, move]) => move.type === 'course' && move.id === id)),
  };
}

type CourseDeletionImpact = ReturnType<typeof courseDeletionImpact>;
interface DeletedCourse {
  course: Course;
  index: number;
  tasks: Task[];
  categories: CustomTaskCategory[];
  overrides: CourseDeletionImpact['overrides'];
}

function detachCourse<T extends { course_id?: string; course_name?: string }>(item: T): T {
  const { course_id, course_name, ...rest } = item;
  return rest as T;
}

function restoreCourseLinks<T extends { id: string; course_id?: string; course_name?: string }>(items: T[], originals: T[]) {
  const previous = new Map(originals.map(item => [item.id, item]));
  return items.map(item => {
    const original = previous.get(item.id);
    return original && !item.course_id && !item.course_name
      ? { ...item, course_id: original.course_id, course_name: original.course_name }
      : item;
  });
}

function normalizeTask(task: Task): Task {
  const { completed, is_completed, ...fields } = task;
  const deadline = task.deadline && normalizeCampusDeadline(task.deadline);
  return { ...fields, deadline: deadline || task.deadline, is_completed: is_completed ?? completed ?? false };
}

function changeTaskCompletion(tasks: Task[], edited: Task, previous: Task | undefined, savedUser?: UserProfile) {
  const user = { ...LOCAL_USER_DEFAULT, ...savedUser };
  const completed = edited.is_completed;
  const xp = user.xp ?? 0;
  const award = completed ? awardTaskXp(xp, edited) : undefined;
  const newXp = award?.newXp ?? Math.max(0, xp - (previous?.completion_reward_xp ?? getTaskCompletionXp(previous)));
  const task = normalizeTask({ ...edited, completion_revision: (previous?.completion_revision ?? 0) + 1,
    completion_reward_xp: award?.gainedXp, completed_at: completed ? new Date().toISOString() : undefined });
  const next = completed ? generateNextRecurringTask(task) ?? undefined : undefined;
  // 旧版本的后继使用随机 ID，按系列和期数识别，保留已编辑的日期和内容。
  const exists = next && tasks.some(item => item.id === next.id || (
    item.parent_recurring_id === next.parent_recurring_id && item.recurrence_streak === next.recurrence_streak));
  const updated = previous ? tasks.map(item => item.id === task.id ? task : item) : [task, ...tasks];
  return { changes: { tasks: next && !exists ? [next, ...updated] : updated,
    user: { ...user, xp: newXp, level: award?.newLevel ?? calculateLevelInfo(newXp).level } },
  result: { task, award, next: exists ? undefined : next } };
}

export const CampusAPI = {
  getUserProfile: async () => ({ ...LOCAL_USER_DEFAULT, ...repository.get('user') }),
  updateUserProfile: (profile: Partial<UserProfile>, original?: Partial<UserProfile>) =>
    repository.update('user', current => {
      const saved = { ...LOCAL_USER_DEFAULT, ...current };
      if (original && (Object.keys(original) as (keyof UserProfile)[]).some(key => saved[key] !== original[key])) {
        throw new RepositoryConflictError();
      }
      return { ...saved, ...profile };
    }),

  getCourses: async () => repository.get('courses') ?? [],
  saveCourse: (course: Course, original?: Course) =>
    repository.update('courses', current => replaceItem(current ?? [], course, false, original)),
  previewCourseDeletion: async (id: string) => courseDeletionImpact(await repository.read(COURSE_DELETION_DOMAINS), id),
  deleteCourse: (id: string, expected: CourseDeletionImpact) => repository.transact<DeletedCourse>(COURSE_DELETION_DOMAINS, current => {
    const courses = current.courses ?? [];
    const index = courses.findIndex(item => item.id === id);
    if (index < 0) throw new RepositoryConflictError();
    const impact = courseDeletionImpact(current, id);
    if (JSON.stringify(impact) !== JSON.stringify(expected)) throw new RepositoryConflictError();
    const tasks = current.tasks ?? [];
    const categories = current.customCategories ?? [];
    const calendarOverrides = { ...current.calendarOverrides };
    for (const key of Object.keys(impact.overrides)) delete calendarOverrides[key];
    return {
      changes: {
        courses: courses.filter(course => course.id !== id),
        tasks: tasks.map(task => task.course_id === id ? detachCourse(task) : task),
        customCategories: categories.map(category => category.course_id === id ? detachCourse(category) : category),
        calendarOverrides,
      },
      result: { course: courses[index], index, tasks: tasks.filter(task => task.course_id === id),
        categories: categories.filter(category => category.course_id === id), overrides: impact.overrides },
    };
  }),
  restoreCourse: (deleted: DeletedCourse) => repository.transact(COURSE_DELETION_DOMAINS, current => {
    const courses = [...(current.courses ?? [])];
    if (courses.some(course => course.id === deleted.course.id)) throw new RepositoryConflictError();
    courses.splice(deleted.index, 0, deleted.course);
    return { changes: { courses, tasks: restoreCourseLinks(current.tasks ?? [], deleted.tasks),
      customCategories: restoreCourseLinks(current.customCategories ?? [], deleted.categories),
      calendarOverrides: { ...deleted.overrides, ...current.calendarOverrides } }, result: undefined };
  }),

  getNotices: async () => repository.get('notices') ?? [],
  toggleNoticeRead: (id: string) => repository.update('notices', current =>
    (current ?? []).map(notice => notice.id === id ? { ...notice, is_read: !notice.is_read } : notice)),
  toggleNoticeStar: (id: string) => repository.update('notices', current =>
    (current ?? []).map(notice => notice.id === id ? { ...notice, is_starred: !notice.is_starred } : notice)),
  convertNoticeToTask: (id: string) => repository.transact(['notices', 'tasks'], current => {
    const notice = current.notices?.find(item => item.id === id);
    if (!notice) throw new RepositoryConflictError();
    const tasks = current.tasks ?? [];
    const description = `来自通知《${notice.title}》：\n${notice.summary}`;
    const existing = tasks.find(task => task.source_notice_id === id) ??
      tasks.find(task => !task.source_notice_id && task.description === description && task.title === `【待办】${notice.title.slice(0, 30)}`);
    if (existing) {
      const task = { ...existing, source_notice_id: id };
      const changes = existing.source_notice_id ? {} : { tasks: replaceItem(tasks, task) };
      return { changes, result: { task, created: false } };
    }
    const title = `【待办】${notice.title.slice(0, 30)}`;
    const tag = detectTaskAutoTag(title, notice.category === 'academic' ? 'homework' : 'campus');
    const task: Task = { id: `t_${crypto.randomUUID()}`, title, description, source_notice_id: id,
      category: tag.category, priority: notice.is_urgent ? 'high' : 'medium',
      deadline: normalizeCampusDeadline(notice.deadline ?? '') ?? campusDate(), created_at: campusDate(),
      is_completed: false, auto_tag_label: tag.label, auto_tag_icon: tag.iconName };
    return { changes: { tasks: [task, ...tasks] }, result: { task, created: true } };
  }),

  getTasks: async () => repository.get('tasks') ?? [],
  saveTask: async (task: Task, original?: Task, focusMinutes?: number, session?: FocusSessionIdentity) => {
    const domains = focusMinutes ? ['tasks', 'user', 'focusHistory'] as const : ['tasks', 'user'] as const;
    const focusRecord = focusMinutes ? createTaskFocusRecord(task.id, task.title, focusMinutes, session) : undefined;
    const result = await repository.transact(domains, current => {
      const tasks = current.tasks ?? [];
      const previous = tasks.find(item => item.id === task.id);
      if (focusRecord && current.focusHistory?.some(record => record.id === focusRecord.id)) {
        return { changes: {}, result: { tasks, focusHistory: undefined } };
      }
      const edited = normalizeTask({ ...previous, ...task });
      if (original && JSON.stringify(original) !== JSON.stringify(previous)) throw new RepositoryConflictError();
      const changes = edited.is_completed !== (previous?.is_completed ?? false)
        ? changeTaskCompletion(tasks, edited, previous, current.user).changes
        : { tasks: replaceItem(tasks, edited, true) };
      const focusHistory = focusRecord ? [focusRecord, ...(current.focusHistory ?? [])] : undefined;
      return { changes: { ...changes, focusHistory }, result: { tasks: changes.tasks, focusHistory } };
    });
    if (result.focusHistory) void checkAndEmitNewlyUnlockedMilestones(result.focusHistory).catch(() => undefined);
    return result.tasks;
  },
  setTaskCompleted: (id: string, completed: boolean, expectedRevision: number) =>
    repository.transact<{ task: Task; award?: ReturnType<typeof awardTaskXp>; next?: Task } | undefined>(['tasks', 'user'], current => {
      const tasks = current.tasks ?? [];
      const previous = tasks.find(task => task.id === id);
      if (!previous || previous.is_completed === completed || (previous.completion_revision ?? 0) !== expectedRevision) {
        return { changes: {}, result: undefined };
      }
      return changeTaskCompletion(tasks, { ...previous, is_completed: completed }, previous, current.user);
    }),
  deleteTask: (id: string) => repository.update('tasks', current => (current ?? []).filter(task => task.id !== id)),
  reorderTasks: (tasks: Task[]) => {
    const positions = new Map(tasks.map((task, index) => [task.id, index]));
    const position = (task: Task) => positions.get(task.id) ?? positions.size;
    return repository.update('tasks', current => [...(current ?? [])].sort((a, b) => position(a) - position(b)));
  },

  getCustomTaskCategories: async () => repository.get('customCategories') ?? [],
  saveCustomTaskCategory: (category: CustomTaskCategory) => repository.update('customCategories', current =>
    replaceItem(current ?? [], category, true)),
  deleteCustomTaskCategory: (id: string) => repository.update('customCategories', current =>
    (current ?? []).filter(category => category.id !== id)),

  getSettings: async () => ({ ...LOCAL_SETTINGS_DEFAULT, ...repository.get('settings') }),
  saveSettings: (settings: Partial<AppSettings>) => repository.update('settings', current =>
    ({ ...LOCAL_SETTINGS_DEFAULT, ...current, ...settings })),

  // 保留用户主动重置演示数据的入口，单次事务提交全部业务域。
  resetAllData: () => repository.transact([...CORE_DOMAINS, 'customCategories'], () => ({
    changes: {
      user: INITIAL_USER, courses: INITIAL_COURSES, notices: INITIAL_NOTICES, tasks: INITIAL_TASKS.map(normalizeTask),
      settings: INITIAL_SETTINGS, customCategories: INITIAL_CUSTOM_CATEGORIES,
    },
    result: undefined,
  })),

  // 12. Global Focus Leaderboard (Campus-wide peer ranking)
  getFocusLeaderboard: async (userFocusMinutes?: number): Promise<FocusLeaderboardData> => {
    try {
      const res = await fetch('/api/focus/leaderboard');
      if (res.ok) {
        const data = await res.json();
        return data;
      }
    } catch (e) {}

    // Fallback & dynamic realistic ranking computation
    return buildRealisticFocusLeaderboard(userFocusMinutes);
  },

  cheerStudent: async (studentId: string): Promise<{ success: boolean; cheerCount: number }> => {
    try {
      const res = await fetch(`/api/focus/cheer/${studentId}`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        return data;
      }
    } catch (e) {}
    return { success: true, cheerCount: 1 };
  },
};

// Realistic mock peer students using CampusOS across university departments
const INITIAL_PEER_STUDENTS: Omit<LeaderboardStudent, 'rank'>[] = [
  {
    id: 'peer_1',
    name: '陈思源',
    avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120&auto=format&fit=crop&q=80',
    college: '计算机学院',
    major: '计算机科学与技术',
    grade: '大三',
    dailyFocusMinutes: 215,
    weeklyFocusMinutes: 1240,
    sessionsCount: 7,
    efficiencyScore: 98,
    streakDays: 14,
    status: 'focusing',
    cheerCount: 42,
  },
  {
    id: 'peer_2',
    name: '张沐辰',
    avatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=120&auto=format&fit=crop&q=80',
    college: '人工智能学院',
    major: '人工智能试验班',
    grade: '大二',
    dailyFocusMinutes: 180,
    weeklyFocusMinutes: 1050,
    sessionsCount: 5,
    efficiencyScore: 96,
    streakDays: 9,
    status: 'focusing',
    cheerCount: 35,
  },
  {
    id: 'peer_3',
    name: '陆心怡',
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120&auto=format&fit=crop&q=80',
    college: '软件学院',
    major: '软件工程',
    grade: '大一',
    dailyFocusMinutes: 155,
    weeklyFocusMinutes: 890,
    sessionsCount: 4,
    efficiencyScore: 95,
    streakDays: 11,
    status: 'completed',
    cheerCount: 28,
  },
  {
    id: 'peer_4',
    name: '王启程',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80',
    college: '控制科学与工程学院',
    major: '自动化',
    grade: '大二',
    dailyFocusMinutes: 115,
    weeklyFocusMinutes: 720,
    sessionsCount: 3,
    efficiencyScore: 92,
    streakDays: 6,
    status: 'resting',
    cheerCount: 19,
  },
  {
    id: 'peer_5',
    name: '许静安',
    avatar: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=120&auto=format&fit=crop&q=80',
    college: '数学科学学院',
    major: '数学与应用数学',
    grade: '大一',
    dailyFocusMinutes: 95,
    weeklyFocusMinutes: 610,
    sessionsCount: 3,
    efficiencyScore: 94,
    streakDays: 8,
    status: 'focusing',
    cheerCount: 15,
  },
  {
    id: 'peer_6',
    name: '赵天泽',
    avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=120&auto=format&fit=crop&q=80',
    college: '网络空间安全学院',
    major: '信息安全',
    grade: '大三',
    dailyFocusMinutes: 80,
    weeklyFocusMinutes: 520,
    sessionsCount: 2,
    efficiencyScore: 90,
    streakDays: 5,
    status: 'completed',
    cheerCount: 12,
  },
  {
    id: 'peer_7',
    name: '周若涵',
    avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=120&auto=format&fit=crop&q=80',
    college: '信息与通信工程学院',
    major: '电子信息工程',
    grade: '大一',
    dailyFocusMinutes: 65,
    weeklyFocusMinutes: 430,
    sessionsCount: 2,
    efficiencyScore: 88,
    streakDays: 4,
    status: 'resting',
    cheerCount: 8,
  },
  {
    id: 'peer_8',
    name: '黄子轩',
    avatar: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=120&auto=format&fit=crop&q=80',
    college: '计算机学院',
    major: '计算机科学与技术',
    grade: '大二',
    dailyFocusMinutes: 50,
    weeklyFocusMinutes: 360,
    sessionsCount: 2,
    efficiencyScore: 89,
    streakDays: 3,
    status: 'completed',
    cheerCount: 6,
  },
  {
    id: 'peer_9',
    name: '孙雨桐',
    avatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=120&auto=format&fit=crop&q=80',
    college: '数据科学学院',
    major: '数据科学与大数据技术',
    grade: '大一',
    dailyFocusMinutes: 35,
    weeklyFocusMinutes: 240,
    sessionsCount: 1,
    efficiencyScore: 86,
    streakDays: 2,
    status: 'resting',
    cheerCount: 4,
  },
];

function buildRealisticFocusLeaderboard(userFocusMinutes?: number): FocusLeaderboardData {
  const currentUser = { ...LOCAL_USER_DEFAULT, ...repository.get('user') };
  const actualUserMinutes = userFocusMinutes ?? summarizeFocusDay(repository.get('focusHistory') ?? [], campusDate()).totalMinutes;

  const currentStudentUser: Omit<LeaderboardStudent, 'rank'> = {
    id: 'user_current',
    name: `${currentUser.username} (我)`,
    avatar: currentUser.avatar,
    college: currentUser.college || '计算机学院',
    major: currentUser.major || '计算机科学与技术',
    grade: currentUser.grade || '大一',
    dailyFocusMinutes: actualUserMinutes,
    weeklyFocusMinutes: actualUserMinutes * 4 + 180,
    sessionsCount: Math.max(1, Math.ceil(actualUserMinutes / 25)),
    efficiencyScore: 94,
    streakDays: 7,
    status: 'focusing',
    cheerCount: 21,
    isCurrentUser: true,
  };

  // Combine peers and user, sort descending by daily focus minutes
  const all = [...INITIAL_PEER_STUDENTS, currentStudentUser].sort((a, b) => b.dailyFocusMinutes - a.dailyFocusMinutes);

  // Assign ranks
  const rankedStudents: LeaderboardStudent[] = all.map((s, idx) => ({
    ...s,
    rank: idx + 1,
  }));

  const userIndex = rankedStudents.findIndex(s => s.isCurrentUser);
  const userRankNum = userIndex >= 0 ? userIndex + 1 : rankedStudents.length;
  const prevStudent = userIndex > 0 ? rankedStudents[userIndex - 1] : null;
  const minutesToNext = prevStudent ? Math.max(1, prevStudent.dailyFocusMinutes - actualUserMinutes + 1) : 0;
  const percentile = Math.min(99, Math.round(((rankedStudents.length - userRankNum + 1) / rankedStudents.length) * 100));

  return {
    updatedAt: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
    students: rankedStudents,
    userRank: {
      rank: userRankNum,
      totalParticipants: rankedStudents.length + 382, // Total students in campus focus pool
      percentile,
      minutesToNextRank: minutesToNext,
    },
  };
}
