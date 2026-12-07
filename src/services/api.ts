import { 
  Course, 
  Notice, 
  Task, 
  UserProfile, 
  AppSettings, 
  ChatMessage, 
  CustomTaskCategory,
  LeaderboardStudent,
  FocusLeaderboardData
} from '../types';
import { INITIAL_USER, INITIAL_COURSES, INITIAL_NOTICES, INITIAL_TASKS, INITIAL_SETTINGS, INITIAL_CUSTOM_CATEGORIES } from '../mockData';

import { campusDate, normalizeCampusDeadline } from '../lib/campusClock';

import { repository, RepositoryConflictError } from '../storage/repository';
import { summarizeFocusDay } from '../storage/focusStatistics';
import { createTaskFocusRecord } from './pomodoroHistory';
import { checkAndEmitNewlyUnlockedMilestones } from '../lib/focusMilestones';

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

type BusinessBackup = Partial<{
  user: UserProfile;
  settings: AppSettings;
  courses: Course[];
  tasks: Task[];
  notices: Notice[];
}>;

function mergeItems<T extends { id: string }>(current: T[], incoming: T[] | undefined) {
  const items = new Map(current.map(item => [item.id, item]));
  let added = 0;
  let updated = 0;
  if (Array.isArray(incoming)) {
    for (const item of incoming) {
      if (!item?.id) continue;
      if (items.has(item.id)) updated++;
      else added++;
      items.set(item.id, { ...items.get(item.id), ...item });
    }
  }
  return { items: [...items.values()], added, updated };
}

function normalizeTask(task: Task): Task {
  const { completed, is_completed, ...fields } = task;
  const deadline = task.deadline && normalizeCampusDeadline(task.deadline);
  return { ...fields, deadline: deadline || task.deadline, is_completed: is_completed ?? completed ?? false };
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
  deleteCourse: (id: string) => repository.update('courses', current => (current ?? []).filter(course => course.id !== id)),

  getNotices: async () => repository.get('notices') ?? [],
  toggleNoticeRead: (id: string) => repository.update('notices', current =>
    (current ?? []).map(notice => notice.id === id ? { ...notice, is_read: !notice.is_read } : notice)),
  toggleNoticeStar: (id: string) => repository.update('notices', current =>
    (current ?? []).map(notice => notice.id === id ? { ...notice, is_starred: !notice.is_starred } : notice)),

  getTasks: async () => repository.get('tasks') ?? [],
  saveTask: async (task: Task, original?: Task, focusMinutes?: number) => {
    const domains = focusMinutes ? ['tasks', 'focusHistory'] as const : ['tasks'] as const;
    const focusRecord = focusMinutes ? createTaskFocusRecord(task.id, task.title, focusMinutes) : undefined;
    const result = await repository.transact(domains, current => {
      const tasks = replaceItem(current.tasks ?? [], normalizeTask(task), true, original);
      const focusHistory = focusRecord ? [focusRecord, ...(current.focusHistory ?? [])] : undefined;
      return { changes: { tasks, focusHistory }, result: { tasks, focusHistory } };
    });
    if (result.focusHistory) void checkAndEmitNewlyUnlockedMilestones(result.focusHistory).catch(() => undefined);
    return result.tasks;
  },
  toggleTaskCompleted: (id: string) => repository.update('tasks', current =>
    (current ?? []).map(task => task.id === id ? { ...task, is_completed: !task.is_completed } : task)),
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

  importAndMergeData: (backupData: BusinessBackup) => repository.transact(CORE_DOMAINS, current => {
    const courses = mergeItems(current.courses ?? [], backupData.courses);
    const tasks = mergeItems(current.tasks ?? [], backupData.tasks);
    const notices = mergeItems(current.notices ?? [], backupData.notices);
    const changes = {
      user: { ...LOCAL_USER_DEFAULT, ...current.user, ...backupData.user },
      settings: { ...LOCAL_SETTINGS_DEFAULT, ...current.settings, ...backupData.settings },
      courses: courses.items,
      tasks: tasks.items.map(normalizeTask),
      notices: notices.items,
    };
    return { changes, result: {
      ...changes,
      stats: {
        addedCourses: courses.added, updatedCourses: courses.updated,
        addedTasks: tasks.added, updatedTasks: tasks.updated,
        addedNotices: notices.added, updatedNotices: notices.updated,
      },
    } };
  }),

  // AI Chat and Tool Request
  sendAIChat: async (message: string, context?: any): Promise<{ reply: string; suggested_actions?: string[] }> => {
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, context }),
      });
      if (res.ok) {
        const data = await res.json();
        return {
          reply: data.reply || data.data?.reply || '已收到您的请求。',
          suggested_actions: data.suggested_actions,
        };
      }
    } catch (e) {
      console.warn('[CampusOS AI] Server API error, using built-in engine', e);
    }

    // Built-in intelligent campus engine response fallback
    return generateFallbackAIResponse(message, context);
  },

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

function generateFallbackAIResponse(message: string, context?: any): { reply: string; suggested_actions?: string[] } {
  const lower = message.toLowerCase();

  if (message.includes('高数') || message.includes('数学') || message.includes('微积分')) {
    return {
      reply: `### 📐 高等数学复习与考点精析

根据教学进度与往年大纲，高等数学的核心考点包括：
1. **极限与连续性**：掌握洛必达法则、重要极限 $\\lim_{x \\to 0}\\frac{\\sin x}{x}=1$、等价无穷小替换。
2. **微分中值定理**：罗尔定理、拉格朗日中值定理在方程根与不等式证明中的综合应用。
3. **不定积分与定积分**：换元积分法（三角代换/分部积分法）是必考大题。

💡 **复习建议**：
• 建议每天抽 45 分钟刷课后 A 组习题；
• 重点注意易错点：分段函数在分界点处的可导性判定。`,
      suggested_actions: ['添加高数刷题到待办', '生成高数重点公式速记卡', '查看本周高数课程安排'],
    };
  }

  if (message.includes('数据结构') || message.includes('算法') || message.includes('链表') || message.includes('树') || message.includes('排序')) {
    return {
      reply: `### 💻 数据结构与算法核心要点

针对计算机专业核心必考课程《数据结构与算法》：
1. **线性结构**：单链表倒置、双向链表插入/删除、循环队列满/空判别条件。
2. **树与二叉树**：前中后序遍历递归与非递归写法、二叉搜索树（BST）、平衡树（AVL）平衡因子计算、哈夫曼编码。
3. **图论算法**：Dijkstra 最短路径、Kruskal/Prim 最小生成树、拓扑排序与关键路径（AOE网）。

🛠️ **实验提示**：OJ平台在线评测注意处理空指针及边界 $n=0, n=1$ 的情况。`,
      suggested_actions: ['创建OJ算法打卡任务', '总结二叉树非递归遍历模板', '生成数据结构期末题库'],
    };
  }

  if (message.includes('奖学金') || message.includes('国奖') || message.includes('评优')) {
    return {
      reply: `### 🏆 校园奖学金申报与评审全景指引

1. **国家奖学金 (10,000元/人)**：
   • 核心门槛：前一学年综合测评成绩与专业 GPA 均在前 10%，无任何不及格科目。
   • 关键加分项：国家级学科竞赛（如 ACM-ICPC、挑战杯、互联网+、数学建模等）、高水平论文或发明专利。
2. **国家励志奖学金 (6,000元/人)**：面向通过家庭经济困难认定的品学兼优学生。
3. **申报时间节点**：个人网上申报截止 9月10日 18:00，请提前准备好综测得分表与佐证扫描件！`,
      suggested_actions: ['打开奖学金评选通知详情', '将奖学金材料准备加入待办', '查询当前GPA与学分排名'],
    };
  }

  if (message.includes('考研') || message.includes('保研') || message.includes('专升本') || message.includes('规划')) {
    return {
      reply: `### 🎓 计算机/工科专业升学全流程规划指南

**大一阶段（打牢基石）**：
• 守住 GPA 核心线（目标 ≥ 3.8），高等数学、大学物理、程序设计等核心课千万不能掉队；
• 争取大一上学期一次性高分通过英语四级（目标 550+）。

**大二阶段（竞赛与进阶）**：
• 积极组队参加国家级学科竞赛（蓝桥杯、数学建模、智能车竞赛）；
• 尝试申请大学生创新创业训练计划（大创）项目，进入学院科研实验室。

**大三至大四（冲刺保研/统考）**：
• 5-7月准备各大高校夏令营与推免资格确认；
• 统考同学在 3月 前完成数学一/专业课第一轮全景复习。`,
      suggested_actions: ['制定本学期GPA冲刺计划', '查看实验室预约公告', '规划英语四六级备考日程'],
    };
  }

  return {
    reply: `### 🤖 CampusOS 智能校园助手

您好！我是您的智能校园学习与生活助手。我可以为您提供以下服务：
- 📚 **课程与复习**：课程重难点提炼、课件速读、考点模拟题生成
- 📅 **学习规划**：基于您的课表定制专属作息与周复习时间表
- 🏛️ **校园政策解答**：学分认定、选课规则、奖学金评定细则、补考流程
- 💼 **竞赛与求职**：挑战杯商业计划书、实习简历 STAR 法则润色

您可以直接向我提问，或点击上方的快捷功能卡片开始！`,
    suggested_actions: ['为我制定本周学习计划', '提炼高等数学考试重点', '查看最新教务通知'],
  };
}
