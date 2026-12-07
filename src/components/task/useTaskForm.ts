import { useState } from 'react';
import { campusDate, addCampusDays, campusWeekday, campusDeadlineDate, normalizeCampusDeadline } from '../../lib/campusClock';
import { detectTaskAutoTag } from '../../lib/taskTags';
import type { Course, RecurrenceFrequency, SubTask, Task, TaskCategory } from '../../types';

export function useTaskForm(task: Task | null | undefined, courses: Course[], showNotice: (message: string) => void) {
  const [formData, setFormData] = useState<Partial<Task>>(() =>
    task || {
      id: `t_${Date.now()}`,
      title: '',
      description: '',
      category: 'homework',
      priority: 'medium',
      deadline: campusDate(),
      is_completed: false,
      course_id: '',
      course_name: '',
      created_at: campusDate(),
      custom_category_id: '',
      custom_category_name: '',
      project_tag: '',
    }
  );

  const [isCategoryManuallySet, setIsCategoryManuallySet] = useState(Boolean(task));
  const initialDeadline = normalizeCampusDeadline(task?.deadline ?? '');
  const [initialDate, initialTime] = (initialDeadline ?? campusDate()).split(' ');
  const [dueDate, setDueDate] = useState<string>(initialDate);
  const [dueTime, setDueTime] = useState<string>(initialTime?.slice(0, 5) ?? '23:59');
  const [hasSpecificTime, setHasSpecificTime] = useState<boolean>(Boolean(initialTime));
  const [isManualTextMode, setIsManualTextMode] = useState(() => Boolean(task?.deadline && !initialDeadline));

  const [isRecurring, setIsRecurring] = useState<boolean>(task?.is_recurring || false);
  const [recurrencePattern, setRecurrencePattern] = useState<RecurrenceFrequency>(task?.recurrence_pattern || 'daily');
  const [recurrenceInterval, setRecurrenceInterval] = useState<number>(task?.recurrence_interval || 1);
  const [recurrenceDaysOfWeek, setRecurrenceDaysOfWeek] = useState<number[]>(task?.recurrence_days_of_week || []);

  const [isWeeklyGoal, setIsWeeklyGoal] = useState<boolean>(task?.is_weekly_goal || (task?.tags?.includes('weekly-goal') ?? false));

  const [focusReminderEnabled, setFocusReminderEnabled] = useState<boolean>(task?.focus_reminder_enabled ?? true);

  const syncDeadline = (newDate: string, newTime: string, specific: boolean) => {
    setDueDate(newDate);
    setDueTime(newTime);
    setHasSpecificTime(specific);
    const combined = specific && newTime ? newDate + ' ' + newTime : newDate;
    setFormData(prev => ({
      ...prev,
      deadline: combined,
    }));
  };

  // 快捷日期统一按校园时钟计算。
  const getDatePreset = (type: 'today' | 'tomorrow' | 'friday' | 'monday'): string => {
    const today = campusDate();
    const weekday = campusWeekday(today);
    if (type === 'tomorrow') return addCampusDays(today, 1);
    if (type === 'friday') return addCampusDays(today, (5 - weekday + 7) % 7);
    if (type === 'monday') return addCampusDays(today, 8 - weekday);
    return today;
  };

  const setDeadlineText = (value: string) => setFormData(prev => ({ ...prev, deadline: value }));

  function toggleDeadlineMode() {
    if (isManualTextMode) {
      const normalized = normalizeCampusDeadline(formData.deadline || campusDate());
      if (!normalized) {
        showNotice('请输入有效的截止日期和时间');
        return;
      }
      const [date, time] = normalized.split(' ');
      syncDeadline(date, time?.slice(0, 5) ?? '23:59', Boolean(time));
    }
    setIsManualTextMode(!isManualTextMode);
  }

  const handleTitleChange = (newTitle: string) => {
    const detected = detectTaskAutoTag(newTitle, formData.category);
    if (!isCategoryManuallySet && detected.keywordMatched) {
      setFormData(prev => ({
        ...prev,
        title: newTitle,
        category: detected.category,
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        title: newTitle,
      }));
    }
  };

  const handleCategorySelect = (ruleCategory: TaskCategory) => {
    setIsCategoryManuallySet(true);
    setFormData(prev => ({
      ...prev,
      category: ruleCategory,
    }));
  };

  function buildTask({ title, deadline, subtasks, completed = Boolean(formData.is_completed),
    fallbackId = `t_${Date.now()}` }: {
    title: string;
    deadline: string;
    subtasks: SubTask[];
    completed?: boolean;
    fallbackId?: string;
  }): Task {
    const selectedCourse = courses.find(course => course.id === formData.course_id);
    const finalTag = detectTaskAutoTag(title, formData.category);
    return {
      id: formData.id || fallbackId,
      title,
      description: formData.description || '',
      category: formData.category || finalTag.category || 'homework',
      priority: formData.priority || 'medium',
      deadline,
      is_completed: completed,
      course_id: formData.course_id,
      course_name: selectedCourse ? selectedCourse.course_name : formData.course_name,
      created_at: formData.created_at || campusDate(),
      auto_tag_label: finalTag.label,
      auto_tag_icon: finalTag.iconName,
      custom_category_id: formData.custom_category_id,
      custom_category_name: formData.custom_category_name,
      project_tag: formData.project_tag,
      subtasks: subtasks.length > 0 ? subtasks : undefined,
      is_recurring: isRecurring,
      recurrence_pattern: isRecurring ? recurrencePattern : 'none',
      recurrence_interval: isRecurring ? Math.max(1, recurrenceInterval) : 1,
      recurrence_days_of_week: isRecurring && recurrenceDaysOfWeek.length > 0 ? recurrenceDaysOfWeek : undefined,
      recurrence_month_day: isRecurring && recurrencePattern === 'monthly' &&
        campusDeadlineDate(formData.deadline) === campusDeadlineDate(task?.deadline)
        ? task?.recurrence_month_day : undefined,
      parent_recurring_id: formData.parent_recurring_id,
      recurrence_streak: formData.recurrence_streak || 0,
      is_weekly_goal: isWeeklyGoal,
      focus_reminder_enabled: focusReminderEnabled,
      tags: isWeeklyGoal
        ? Array.from(new Set([...(formData.tags || []), 'weekly-goal']))
        : (formData.tags || []).filter(t => t !== 'weekly-goal'),
    };
  }

  return {
    formData, setFormData, handleTitleChange, handleCategorySelect, buildTask,
    isWeeklyGoal, setIsWeeklyGoal, focusReminderEnabled, setFocusReminderEnabled,
    deadline: { dueDate, dueTime, hasSpecificTime, isManualTextMode, deadlineText: formData.deadline ?? '',
      setDeadlineText, syncDeadline, getDatePreset, toggleDeadlineMode },
    recurrence: { isRecurring, setIsRecurring, recurrencePattern, setRecurrencePattern,
      recurrenceInterval, setRecurrenceInterval, recurrenceDaysOfWeek, setRecurrenceDaysOfWeek },
  };
}
