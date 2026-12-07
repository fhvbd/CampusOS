import { addCampusDays, campusDate, campusTime, campusWeekday } from '../lib/campusClock';
import { Task, Course, UserProfile, AppSettings } from '../types';
import { getAiContext, parseAiJson, requestAi, resolveAiTool } from './aiClient';
import type { AiMetadata } from '../lib/aiContract';

export type PlanMode = 'balanced' | 'urgent_homework' | 'exam_sprint';

export interface StudyScheduleBlock {
  id: string;
  dayLabel: string;
  dateStr: string;
  timeSlot: string; // e.g. "08:30 - 10:00"
  periodName: '清晨早读' | '上午深度' | '午后巩固' | '傍晚复盘' | '晚间攻坚';
  title: string;
  description: string;
  relatedTaskTitle?: string;
  courseName?: string;
  priority: 'high' | 'medium';
  pomodoroCount: number; // suggested focus sessions
  isBreak?: boolean;
}

export interface SmartStudyPlanResult {
  ai: AiMetadata;
  id: string;
  generatedAt: string;
  mode: PlanMode;
  modeLabel: string;
  summaryQuote: string;
  highPriorityTasksCount: number;
  upcomingDeadlinesCount: number;
  scheduleBlocks: StudyScheduleBlock[];
  keyMilestones: {
    deadline: string;
    title: string;
    courseOrTag: string;
    urgentTag: string;
  }[];
  markdownContent: string;
  aiAdvice: string[];
}

export async function generateSmartStudyPlan({
  tasks,
  courses,
  user,
  settings,
  mode = 'balanced',
}: {
  tasks: Task[];
  courses: Course[];
  user: UserProfile;
  settings: AppSettings;
  mode?: PlanMode;
}): Promise<SmartStudyPlanResult> {
  const allPending = tasks.filter(task => !task.is_completed);
  const highPriority = allPending.filter(task => task.priority === 'high');
  const blocks = buildSmartScheduleBlocks(highPriority, allPending);
  const milestones = buildKeyMilestones(highPriority, allPending, courses);
  const modeLabels: Record<PlanMode, string> = {
    balanced: '均衡学习',
    urgent_homework: '优先处理临期待办',
    exam_sprint: '考前复习冲刺',
  };
  const pending = [...highPriority, ...allPending.filter(task => task.priority !== 'high')].slice(0, 10).map(task => ({
    title: task.title.slice(0, 100), deadline: task.deadline?.slice(0, 32), course: task.course_name?.slice(0, 80),
  }));
  const sessions = courses.slice(0, 15).map(course => ({
    name: course.course_name.slice(0, 80), weekday: course.day_of_week, time: course.start_time + '–' + course.end_time,
  }));
  const slots = blocks.map(block => ({
    id: block.id, date: block.dateStr, time: block.timeSlot, task: block.relatedTaskTitle?.slice(0, 100),
  }));
  const prompt = [
    '请为大学生安排 3 天自习。输出 JSON 对象，包含 summary（简短说明）、advice（至多 3 条字符串）、blocks（数组）。',
    '每个 blocks 元素包含给定的 id、title、description、pomodoroCount（1 到 4 的整数）。每个时段恰好输出一次，不添加新的日期或时段。',
    '安排与课程冲突时，请在该时段说明调整方式。仅使用给定的课程与待办信息。',
    JSON.stringify({ mode: modeLabels[mode], week: settings.current_week, pending, sessions, slots }),
  ].join('\n');
  const response = await requestAi(prompt, { operation: 'smart_study_plan', context: getAiContext(user.major, courses) });
  const result = resolveAiTool(response, reply => parseModelPlan(reply, blocks), () => ({
    summaryQuote: '按未完成待办的优先级安排三天自习时段。可在写入前检查标题与截止时间。',
    aiAdvice: ['先处理临近截止的任务。', '每个时段结束后记录下一步。'],
    scheduleBlocks: blocks,
  }));
  const { summaryQuote, aiAdvice, scheduleBlocks } = result.value;
  const markdownContent = [
    '### 自习与备考计划',
    summaryQuote,
    ...scheduleBlocks.map(block => `- **${block.dateStr} ${block.timeSlot}** ${block.title}（${block.pomodoroCount} 个番茄钟）\n  ${block.description}`),
    '### 学习建议',
    ...aiAdvice.map(advice => '- ' + advice),
  ].join('\n\n');

  return {
    id: 'plan_' + crypto.randomUUID(), generatedAt: campusTime(), mode, modeLabel: modeLabels[mode],
    highPriorityTasksCount: highPriority.length, upcomingDeadlinesCount: allPending.length,
    summaryQuote, aiAdvice, scheduleBlocks, keyMilestones: milestones, markdownContent, ai: result.ai,
  };
}

function parseModelPlan(reply: string, slots: StudyScheduleBlock[]) {
  const body = parseAiJson(reply);
  if (!body || typeof body !== 'object') return null;
  const { summary, advice, blocks } = body as Record<string, unknown>;
  if (typeof summary !== 'string' || !summary.trim() ||
      !Array.isArray(advice) || advice.length > 3 || !advice.every(item => typeof item === 'string') ||
      !Array.isArray(blocks) || blocks.length !== slots.length) return null;
  const scheduleBlocks: StudyScheduleBlock[] = [];
  for (const slot of slots) {
    const item = blocks.find(block => block?.id === slot.id);
    if (!item || typeof item.title !== 'string' || !item.title.trim() ||
        typeof item.description !== 'string' || !item.description.trim() ||
        !Number.isInteger(item.pomodoroCount) || item.pomodoroCount < 1 || item.pomodoroCount > 4) return null;
    scheduleBlocks.push({
      ...slot,
      title: item.title.trim().slice(0, 120),
      description: item.description.trim().slice(0, 300),
      pomodoroCount: item.pomodoroCount,
    });
  }
  return { value: {
    summaryQuote: summary.trim().slice(0, 300),
    aiAdvice: advice.map(item => item.trim().slice(0, 180)).filter(Boolean),
    scheduleBlocks,
  } };
}

function buildSmartScheduleBlocks(
  highPriorityTasks: Task[],
  allPendingTasks: Task[],
): StudyScheduleBlock[] {
  const blocks: StudyScheduleBlock[] = [];

  const today = campusDate();
  const days = ['今日', '明日', '后天'].map((label, offset) => {
    const dateStr = addCampusDays(today, offset);
    const weekday = '一二三四五六日'[campusWeekday(dateStr) - 1];
    return { label: label + '（周' + weekday + '）', dateStr };
  });

  let taskPointer = 0;
  const pool = highPriorityTasks.length > 0 ? highPriorityTasks : allPendingTasks;

  days.forEach((day, dayIdx) => {
    // Block 1: Morning Focus (08:30 - 11:30)
    const taskForMorning = pool[taskPointer % pool.length];
    taskPointer++;
    blocks.push({
      id: `blk_${dayIdx}_1`,
      dayLabel: day.label,
      dateStr: day.dateStr,
      timeSlot: '08:30 - 11:00',
      periodName: '上午深度',
      title: taskForMorning ? `高优攻坚：${taskForMorning.title}` : '核心理论课重难点推导与自研',
      description: '集中处理最有挑战的一项任务，先完成可检验的小步骤。',
      relatedTaskTitle: taskForMorning?.title,
      courseName: taskForMorning?.course_name,
      priority: 'high',
      pomodoroCount: 3,
    });

    // Block 2: Afternoon Course & Lab Review (14:30 - 17:00)
    const taskForAfternoon = pool[taskPointer % pool.length];
    taskPointer++;
    blocks.push({
      id: `blk_${dayIdx}_2`,
      dayLabel: day.label,
      dateStr: day.dateStr,
      timeSlot: '14:30 - 17:00',
      periodName: '午后巩固',
      title: taskForAfternoon ? `实战突破：${taskForAfternoon.title}` : '练习课程内容并完成随堂作业',
      description: '选择一道代表性练习并核对完成情况。',
      relatedTaskTitle: taskForAfternoon?.title,
      courseName: taskForAfternoon?.course_name,
      priority: taskForAfternoon?.priority === 'high' ? 'high' : 'medium',
      pomodoroCount: 2,
    });

    // Block 3: Evening Sprint & Consolidation (19:00 - 21:30)
    const taskForEvening = pool[taskPointer % pool.length];
    taskPointer++;
    blocks.push({
      id: `blk_${dayIdx}_3`,
      dayLabel: day.label,
      dateStr: day.dateStr,
      timeSlot: '19:00 - 21:30',
      periodName: '晚间攻坚',
      title: taskForEvening ? `闭环冲刺：${taskForEvening.title}` : '大作业排版校验与第二日课表预读',
      description: '查漏补缺，将今日完成的学习成果提交至平台或整理为康奈尔知识卡片。',
      relatedTaskTitle: taskForEvening?.title,
      courseName: taskForEvening?.course_name,
      priority: 'medium',
      pomodoroCount: 2,
    });
  });

  return blocks;
}

function buildKeyMilestones(
  highPriorityTasks: Task[],
  allPendingTasks: Task[],
  courses: Course[]
) {
  const milestones: {
    deadline: string;
    title: string;
    courseOrTag: string;
    urgentTag: string;
  }[] = [];

  const urgentTasks = highPriorityTasks.length > 0 ? highPriorityTasks : allPendingTasks;

  urgentTasks.slice(0, 4).forEach(t => {
    milestones.push({
      deadline: t.deadline || '本周内',
      title: t.title,
      courseOrTag: t.course_name || t.custom_category_name || '学业大作业',
      urgentTag: t.priority === 'high' ? '🔥 极高优' : '⏳ 待节点',
    });
  });

  courses.forEach(c => {
    if (c.exam_date) {
      milestones.push({
        deadline: `${c.exam_date} ${c.exam_time || ''}`.trim(),
        title: `《${c.course_name}》期中/期末考`,
        courseOrTag: c.classroom,
        urgentTag: '🎯 考点迎战',
      });
    }
  });

  return milestones;
}
