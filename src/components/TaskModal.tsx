import { campusDate, normalizeCampusDeadline } from '../lib/campusClock';
import type { FocusSessionIdentity } from '../services/pomodoroHistory';
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, lazy, Suspense } from 'react';
import {
  X,
  CheckSquare,
  Save,
  BookOpen,
  Sparkles,
  Plus,
  Settings2,
  Trash2,
  Folder,
  Check,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Target,
  Tag as TagIcon,
  Share2,
  Filter,
} from 'lucide-react';
import { Task, TaskCategory, TaskPriority, Course, CustomTaskCategory } from '../types';
import { copyTaskShareLink } from '../lib/taskShare';
import { 
  detectTaskAutoTag, 
  getTaskTagIcon, 
  TASK_TAG_RULES, 
  CUSTOM_CATEGORY_COLORS, 
  CATEGORY_ICON_OPTIONS, 
  getCategoryColorClasses 
} from '../lib/taskTags';
import { CampusAPI } from '../services/api';
import { INITIAL_CUSTOM_CATEGORIES } from '../mockData';
import { TaskFocusTimerCard } from './TaskFocusTimerCard';
import { DialogScope } from './DialogScope';
import { LoadingContent } from './LoadingContent';
import { TaskDeadlineFields } from './task/TaskDeadlineFields';
import { TaskRecurrenceFields } from './task/TaskRecurrenceFields';
import { TaskSubtaskFields } from './task/TaskSubtaskFields';
import { useTaskForm } from './task/useTaskForm';
import { useTaskSubtasks } from './task/useTaskSubtasks';

const TaskFocusHistoryChart = lazy(() => import('./TaskFocusHistoryChart').then(module => ({ default: module.TaskFocusHistoryChart })));

interface TaskModalProps {
  task?: Task | null;
  courses: Course[];
  tasks?: Task[];
  isOpen: boolean;
  onClose: () => void;
  onSave: (task: Task, durationMinutes?: number, session?: FocusSessionIdentity) => void | Promise<void>;
  customCategories?: CustomTaskCategory[];
  onSaveCustomCategory?: (category: CustomTaskCategory) => void;
  onDeleteCustomCategory?: (categoryId: string) => void;
  onSelectTask?: (task: Task) => void;
  onFilterByTag?: (tagId: string) => void;
  onStartTaskFocus?: (task: Task) => void;
}

export const TaskModal: React.FC<TaskModalProps> = ({ isOpen, ...props }) => (
  isOpen ? (
    <DialogScope label="待办编辑器" onClose={props.onClose}>
      <TaskModalEditor key={props.task ? 'task:' + props.task.id : 'new'} {...props} />
    </DialogScope>
  ) : null
);

function TaskModalEditor({ task, onSelectTask, ...props }: Omit<TaskModalProps, 'isOpen'>) {
  const [localTask, setLocalTask] = useState(task);
  const selected = onSelectTask ? task : localTask;
  return <TaskModalContent key={selected?.id ?? 'new'} {...props} task={selected}
    onSelectTask={onSelectTask ?? setLocalTask} />;
}

const TaskModalContent: React.FC<Omit<TaskModalProps, 'isOpen'>> = ({
  task,
  courses,
  tasks = [],
  onClose,
  onSave,
  customCategories: externalCustomCategories,
  onSaveCustomCategory: externalOnSaveCategory,
  onDeleteCustomCategory: externalOnDeleteCategory,
  onSelectTask,
  onFilterByTag,
  onStartTaskFocus,
}) => {
  // Local fallback state if categories are not passed from parent
  const [internalCategories, setInternalCategories] = useState<CustomTaskCategory[]>(INITIAL_CUSTOM_CATEGORIES);

  useEffect(() => {
    if (!externalCustomCategories) {
      CampusAPI.getCustomTaskCategories().then(data => {
        setInternalCategories(data);
      });
    }
  }, [externalCustomCategories]);

  const activeCategories = externalCustomCategories || internalCategories;


  // Category Management Panel state
  const [isManagingCategories, setIsManagingCategories] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatType, setNewCatType] = useState<'project' | 'course' | 'custom'>('project');
  const [newCatColor, setNewCatColor] = useState<string>('purple');
  const [newCatIcon, setNewCatIcon] = useState<string>('Sparkles');
  const [newCatCourseId, setNewCatCourseId] = useState<string>('');
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isLinkCopied, setIsLinkCopied] = useState<boolean>(false);
  const [managementSubTab, setManagementSubTab] = useState<'manage' | 'filter'>('manage');
  const [modalFilterTagId, setModalFilterTagId] = useState<string | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const [focusHistoryRefreshKey, setFocusHistoryRefreshKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const noticeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      window.clearTimeout(closeTimer.current);
      window.clearTimeout(noticeTimer.current);
    };
  }, []);

  const showNotice = (msg: string) => {
    setActionNotice(msg);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setActionNotice(null), 3000);
  };

  const { formData, setFormData, handleTitleChange, handleCategorySelect, buildTask,
    isWeeklyGoal, setIsWeeklyGoal, focusReminderEnabled, setFocusReminderEnabled,
    deadline, recurrence } = useTaskForm(task, courses, showNotice);
  const subtaskEditor = useTaskSubtasks(task, formData, courses, showNotice);
  const { subtasks, setSubtasks } = subtaskEditor;
  const deadlinePreview = normalizeCampusDeadline(formData.deadline ?? '') ?? campusDate();

  // Compute tasks filtered by tag inside TaskModal
  const filteredModalTasks = useMemo(() => {
    if (!tasks || !modalFilterTagId) return [];
    if (modalFilterTagId === 'all') return tasks;
    return tasks.filter(t => 
      t.custom_category_id === modalFilterTagId || 
      t.custom_category_name === modalFilterTagId ||
      t.project_tag === modalFilterTagId
    );
  }, [tasks, modalFilterTagId]);

  const getTagTaskCount = (cat: CustomTaskCategory) => {
    if (!tasks) return 0;
    return tasks.filter(t => 
      t.custom_category_id === cat.id || 
      t.custom_category_name === cat.name ||
      t.project_tag === cat.name
    ).length;
  };

  // 自动分类提示
  const autoTag = detectTaskAutoTag(formData.title || '', formData.category);
  const TagIconComponent = getTaskTagIcon(autoTag.iconName);

  // 切换自定义分类
  const handleCustomCategoryToggle = (category: CustomTaskCategory) => {
    if (formData.custom_category_id === category.id) {
      // Deselect
      setFormData(prev => ({
        ...prev,
        custom_category_id: undefined,
        custom_category_name: undefined,
        project_tag: prev.project_tag === category.name ? undefined : prev.project_tag,
      }));
      return;
    }

    // Select category
    const update: Partial<Task> = {
      custom_category_id: category.id,
      custom_category_name: category.name,
    };

    if (category.type === 'project') {
      update.project_tag = category.name;
    } else if (category.type === 'course' && category.course_id) {
      update.course_id = category.course_id;
      const linkedCourse = courses.find(c => c.id === category.course_id);
      if (linkedCourse) {
        update.course_name = linkedCourse.course_name;
      }
    }

    setFormData(prev => ({
      ...prev,
      ...update,
    }));
  };

  // Handle saving a brand new custom category
  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;

    let linkedCourseName: string | undefined = undefined;
    if (newCatType === 'course' && newCatCourseId) {
      const matched = courses.find(c => c.id === newCatCourseId);
      if (matched) {
        linkedCourseName = matched.course_name;
      }
    }

    const newCategory: CustomTaskCategory = {
      id: `cc_${Date.now()}`,
      name: newCatName.trim(),
      type: newCatType,
      color: newCatColor,
      iconName: newCatIcon,
      course_id: newCatType === 'course' ? newCatCourseId : undefined,
      course_name: linkedCourseName,
      created_at: campusDate(),
    };

    if (externalOnSaveCategory) {
      externalOnSaveCategory(newCategory);
    } else {
      const updated = await CampusAPI.saveCustomTaskCategory(newCategory);
      setInternalCategories(updated);
    }

    // Auto-select the newly created category for the current task
    setFormData(prev => ({
      ...prev,
      custom_category_id: newCategory.id,
      custom_category_name: newCategory.name,
      project_tag: newCatType === 'project' ? newCategory.name : prev.project_tag,
      course_id: newCategory.course_id || prev.course_id,
      course_name: linkedCourseName || prev.course_name,
    }));

    setNewCatName('');
    showNotice(`分类标签「${newCategory.name}」已添加并选定！`);
  };

  // Handle deleting a custom category
  const handleDeleteCategory = async (categoryId: string, categoryName: string) => {
    if (externalOnDeleteCategory) {
      externalOnDeleteCategory(categoryId);
    } else {
      const updated = await CampusAPI.deleteCustomTaskCategory(categoryId);
      setInternalCategories(updated);
    }

    // Clear from form if current task was using it
    if (formData.custom_category_id === categoryId) {
      setFormData(prev => ({
        ...prev,
        custom_category_id: undefined,
        custom_category_name: undefined,
        project_tag: prev.project_tag === categoryName ? undefined : prev.project_tag,
      }));
    }

    showNotice(`分类「${categoryName}」已删除`);
  };

  // Batch import categories from enrolled courses
  const handleImportCoursesAsCategories = async () => {
    if (courses.length === 0) {
      showNotice('当前课表中暂无课程');
      return;
    }

    let addedCount = 0;
    for (const course of courses) {
      const exists = activeCategories.some(
        c => c.course_id === course.id || c.name === course.course_name
      );
      if (!exists) {
        const newCat: CustomTaskCategory = {
          id: `cc_course_${course.id}_${Date.now()}`,
          name: course.course_name,
          type: 'course',
          course_id: course.id,
          course_name: course.course_name,
          color: course.color === 'emerald' ? 'emerald' : course.color === 'purple' ? 'purple' : 'blue',
          iconName: 'BookOpen',
          created_at: campusDate(),
        };
        if (externalOnSaveCategory) {
          externalOnSaveCategory(newCat);
        } else {
          await CampusAPI.saveCustomTaskCategory(newCat);
        }
        addedCount++;
      }
    }

    if (!externalOnSaveCategory) {
      const updated = await CampusAPI.getCustomTaskCategories();
      setInternalCategories(updated);
    }

    showNotice(addedCount > 0 ? `已成功将 ${addedCount} 门课程转化为专属标签！` : '课表中的课程已全部存在标签');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title?.trim()) {
      showNotice('请输入待办标题');
      return;
    }
    const deadline = normalizeCampusDeadline(formData.deadline || campusDate());
    if (!deadline) {
      showNotice('请输入有效的截止日期和时间');
      return;
    }

    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      await onSave(buildTask({ title: formData.title.trim(), deadline, subtasks }));
      if (active.current) onClose();
    } catch {
      if (active.current) showNotice('待办尚未保存，请重试');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  // Handle in-modal focus timer completion
  const handleTimerSessionComplete = async (durationMinutes: number, session: FocusSessionIdentity) => {
    const taskTitle = formData.title?.trim() || task?.title || '待办任务';
    
    const updatedSubtasks = subtasks.map(st => ({ ...st, is_completed: true }));
    const completedTask = buildTask({
      title: taskTitle, deadline: deadlinePreview, subtasks: updatedSubtasks,
      completed: true, fallbackId: `t_${session.id}`,
    });
    await onSave(completedTask, durationMinutes, session);
    if (!active.current) return;
    setSubtasks(updatedSubtasks);
    setFocusHistoryRefreshKey(prev => prev + 1);
    setFormData(prev => ({ ...prev, id: completedTask.id, is_completed: true }));
    showNotice(`专注 ${durationMinutes} 分钟已保存到本机，待办与子任务已完成`);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      onClose();
    }, 1200);
  };

  // Expand to full-screen focus mode handler
  const handleExpandFocus = () => {
    if (!onStartTaskFocus) return;
    const taskTitle = formData.title?.trim() || task?.title || '待办任务';
    onClose();
    onStartTaskFocus(buildTask({ title: taskTitle, deadline: deadlinePreview, subtasks }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
      <div className="glass-panel rounded-3xl max-w-lg w-full max-h-[calc(100dvh-1.5rem)] sm:max-h-[92dvh] shadow-2xl border border-white/80 backdrop-blur-2xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/60 bg-white/40 backdrop-blur-xl flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 text-indigo-700 flex items-center justify-center font-bold shadow-2xs">
              <CheckSquare className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 ref={heading} tabIndex={-1} data-dialog-initial-focus className="font-black text-base text-slate-900">
                {task ? '编辑待办任务' : '新建待办事项'}
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">支持自定义项目/课程专属标签与智能语义识别</p>
            </div>
          </div>
          <button
            type="button" aria-label="关闭待办" onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white/80 cursor-pointer transition-all active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Feedback Banner if action performed */}
        {actionNotice && (
          <div role="status" className="bg-indigo-600 text-white text-[11px] font-bold px-6 py-2 flex items-center gap-1.5 animate-in slide-in-from-top duration-150 shrink-0">
            <Check className="h-3.5 w-3.5" />
            <span>{actionNotice}</span>
          </div>
        )}

        {/* Form Container (Scrollable) */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col text-xs">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          
            {/* Title with live Auto-Tag hint */}
            <div className="space-y-2">
              <label htmlFor="task-title" className="block font-bold text-slate-700">待办标题 *</label>
              <input
                id="task-title" type="text"
                required
                value={formData.title || ''}
                onChange={e => handleTitleChange(e.target.value)}
                placeholder="例如：周五计算机网络期末考试复习、完成离散数学大作业、挑战杯答辩会议"
                className="w-full px-4 py-2.5 border border-white/90 rounded-2xl bg-white/70 backdrop-blur-md focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium shadow-2xs text-slate-900 text-base sm:text-sm"
              />

              {/* Smart Auto-Tag Detection Banner */}
              <div className="flex items-center justify-between p-2.5 rounded-2xl bg-white/60 border border-white/80 backdrop-blur-xs gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="flex items-center gap-1 text-[11px] text-slate-500 font-semibold shrink-0">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                    <span>自动标签：</span>
                  </span>

                  <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-black border shadow-2xs ${autoTag.badgeClass}`}>
                    <TagIconComponent className="h-3.5 w-3.5" />
                    <span>{autoTag.label}</span>
                  </span>

                  {autoTag.keywordMatched && (
                    <span className="text-[10px] text-slate-400 font-medium truncate hidden sm:inline">
                      (匹配关键词: <strong className="text-slate-600 font-bold">「{autoTag.keywordMatched}」</strong>)
                    </span>
                  )}
                </div>

                <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50/80 px-2 py-0.5 rounded-lg border border-indigo-100/60 shrink-0">
                  实时语义识别
                </span>
              </div>
            </div>

            {/* SECTION: Custom Categories & Project Tags (NEW FEATURE) */}
            <div className="p-3.5 rounded-2xl bg-linear-to-br from-indigo-500/5 via-purple-500/5 to-white/70 border border-indigo-200/60 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <TagIcon className="h-3.5 w-3.5 text-indigo-600" />
                  <label className="font-black text-slate-800 text-xs">项目与课程专属分类 (自定义类别)</label>
                </div>

                <button
                  type="button"
                  onClick={() => setIsManagingCategories(prev => !prev)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 bg-white/80 hover:bg-white px-2.5 py-1 rounded-xl border border-indigo-200/80 shadow-2xs transition-all cursor-pointer"
                >
                  <Settings2 className="h-3 w-3" />
                  <span>{isManagingCategories ? '收起管理面板' : '管理与新建分类'}</span>
                  {isManagingCategories ? <ChevronUp className="h-3 w-3 ml-0.5" /> : <ChevronDown className="h-3 w-3 ml-0.5" />}
                </button>
              </div>

              {/* Custom Category Selection Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {activeCategories.map(cat => {
                  const isSelected = formData.custom_category_id === cat.id;
                  const style = getCategoryColorClasses(cat.color);
                  const IconComp = getTaskTagIcon(cat.iconName || (cat.type === 'course' ? 'BookOpen' : 'Folder'));

                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleCustomCategoryToggle(cat)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                        isSelected
                          ? `${style.bgClass} ${style.textClass} ${style.borderClass} ring-2 ring-indigo-500/40 shadow-xs scale-102`
                          : 'bg-white/80 hover:bg-white text-slate-700 border-white/90 shadow-2xs'
                      }`}
                    >
                      <IconComp className="h-3 w-3 shrink-0" />
                      <span>{cat.name}</span>
                      {isSelected && <Check className="h-3 w-3 text-indigo-700 shrink-0 ml-0.5" />}
                    </button>
                  );
                })}

                {activeCategories.length === 0 && (
                  <div className="text-[11px] text-slate-400 py-1">
                    暂无自定义分类，点击右上角「管理与新建分类」添加项目或课程标签。
                  </div>
                )}
              </div>

              {/* Active Selected Category Summary Pill */}
              {formData.custom_category_name && (
                <div className="flex items-center justify-between text-[11px] pt-1 border-t border-indigo-100/60">
                  <span className="text-slate-500 font-medium flex items-center gap-1">
                    <span>当前选定分类：</span>
                    <span className="font-bold text-indigo-700 bg-indigo-100/70 px-2 py-0.5 rounded-lg border border-indigo-200">
                      {formData.custom_category_name}
                    </span>
                    {formData.project_tag && (
                      <span className="text-[10px] text-slate-400 font-mono">
                        (项目: {formData.project_tag})
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFormData(prev => ({
                        ...prev,
                        custom_category_id: undefined,
                        custom_category_name: undefined,
                        project_tag: undefined,
                      }));
                    }}
                    className="text-slate-400 hover:text-rose-600 font-bold cursor-pointer"
                  >
                    清除分类
                  </button>
                </div>
              )}

              {/* EXPANDABLE CATEGORY MANAGEMENT INTERFACE */}
              {isManagingCategories && (
                <div className="mt-3 p-3.5 rounded-2xl bg-white/90 border border-indigo-200/80 shadow-inner space-y-3.5 animate-in fade-in duration-200">

                  {/* 1. Sub-Tabs: Create & Manage Tags vs Filter Tasks by Tag */}
                  <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
                    <div className="flex items-center gap-1.5 p-0.5 rounded-xl bg-slate-100">
                      <button
                        type="button"
                        onClick={() => setManagementSubTab('manage')}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          managementSubTab === 'manage'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        🏷️ 创建与管理标签
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setManagementSubTab('filter');
                          if (!modalFilterTagId && activeCategories.length > 0) {
                            setModalFilterTagId(activeCategories[0].id);
                          } else if (!modalFilterTagId) {
                            setModalFilterTagId('all');
                          }
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                          managementSubTab === 'filter'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Filter className="h-3 w-3" />
                        <span>按标签筛选待办</span>
                        {modalFilterTagId && (
                          <span className="h-1.5 w-1.5 rounded-full bg-indigo-600" />
                        )}
                      </button>
                    </div>

                    <span className="text-[10px] text-slate-400 font-medium">
                      共 {activeCategories.length} 个颜色标签
                    </span>
                  </div>

                  {managementSubTab === 'manage' && (
                    <>
                      {/* Add New Category Subsection */}
                      <div className="space-y-2.5 pb-3 border-b border-slate-100">
                        <div className="flex items-center justify-between">
                          <span className="font-black text-slate-800 text-[11px] flex items-center gap-1">
                            <Plus className="h-3.5 w-3.5 text-indigo-600" />
                            <span>创建新项目 / 课程分类标签</span>
                          </span>

                          <button
                            type="button"
                            onClick={handleImportCoursesAsCategories}
                            className="text-[10px] font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-100"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>从本学期课表批量导入</span>
                          </button>
                        </div>

                        {/* Input and Category Type */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="sm:col-span-2">
                            <input
                              type="text"
                              value={newCatName}
                              onChange={e => setNewCatName(e.target.value)}
                              placeholder="输入新分类名称 (如：挑战杯项目、操作系统大作业)"
                              className="w-full px-3 py-1.5 border border-slate-200 rounded-xl bg-slate-50/50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium text-slate-900 text-xs"
                            />
                          </div>

                          <div>
                            <select
                              value={newCatType}
                              onChange={e => {
                                const t = e.target.value as 'project' | 'course' | 'custom';
                                setNewCatType(t);
                                if (t === 'course' && courses.length > 0 && !newCatName) {
                                  setNewCatCourseId(courses[0].id);
                                  setNewCatName(courses[0].course_name);
                                }
                              }}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-xl bg-slate-50/50 font-bold text-slate-800 text-xs cursor-pointer"
                            >
                              <option value="project">📁 独立项目 (Project)</option>
                              <option value="course">📚 课程专属 (Course)</option>
                              <option value="custom">🏷️ 综合分类 (Custom)</option>
                            </select>
                          </div>
                        </div>

                        {/* If Course type selected, optional course linkage */}
                        {newCatType === 'course' && (
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold text-slate-500 shrink-0">选择关联课程：</span>
                            <select
                              value={newCatCourseId}
                              onChange={e => {
                                const cId = e.target.value;
                                setNewCatCourseId(cId);
                                const found = courses.find(c => c.id === cId);
                                if (found && !newCatName) {
                                  setNewCatName(found.course_name);
                                }
                              }}
                              className="flex-1 px-2.5 py-1 border border-slate-200 rounded-xl bg-white font-medium text-slate-800 text-[11px] cursor-pointer"
                            >
                              <option value="">-- 选择现有课程 --</option>
                              {courses.map(c => (
                                <option key={c.id} value={c.id}>{c.course_name}</option>
                              ))}
                            </select>
                          </div>
                        )}

                        {/* Color and Icon Picker Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {/* Color Swatches */}
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-slate-500 mr-0.5">主题色：</span>
                            {Object.values(CUSTOM_CATEGORY_COLORS).map(color => (
                              <button
                                key={color.id}
                                type="button"
                                onClick={() => setNewCatColor(color.id)}
                                title={color.label}
                                className={`h-5 w-5 rounded-full transition-all cursor-pointer border ${
                                  newCatColor === color.id
                                    ? 'ring-2 ring-indigo-500 ring-offset-1 scale-115 border-slate-400'
                                    : 'opacity-70 hover:opacity-100 border-transparent'
                                }`}
                                style={{ backgroundColor: color.dotColor }}
                              />
                            ))}
                          </div>

                          {/* Icon Selection */}
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-slate-500">图标：</span>
                            <select
                              value={newCatIcon}
                              onChange={e => setNewCatIcon(e.target.value)}
                              className="px-2 py-1 border border-slate-200 rounded-xl bg-white font-bold text-slate-700 text-[10px] cursor-pointer"
                            >
                              {CATEGORY_ICON_OPTIONS.map(opt => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              onClick={handleCreateCategory}
                              className="px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-[11px] shadow-xs cursor-pointer transition-all active:scale-95"
                            >
                              确认添加
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Existing Categories Management List */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                          <span>已保存的分类清单 ({activeCategories.length})</span>
                          <span className="text-[10px] text-slate-400 font-normal">点击垃圾桶可移除</span>
                        </div>

                        <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                          {activeCategories.map(cat => {
                            const colorStyle = getCategoryColorClasses(cat.color);
                            const IconComp = getTaskTagIcon(cat.iconName || 'Folder');
                            const count = getTagTaskCount(cat);

                            return (
                              <div
                                key={cat.id}
                                className="flex items-center justify-between p-2 rounded-xl bg-slate-50/80 hover:bg-slate-100/80 border border-slate-200/60 text-[11px]"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-bold ${colorStyle.badgeClass}`}>
                                    <IconComp className="h-3 w-3" />
                                    <span className="truncate max-w-36">{cat.name}</span>
                                  </span>
                                  <span className="text-[10px] text-slate-400 font-medium">
                                    {cat.type === 'course' ? '📚 课程' : cat.type === 'project' ? '📁 项目' : '🏷️ 通用'}
                                  </span>
                                  {tasks.length > 0 && (
                                    <span className="text-[10px] font-mono text-indigo-600 font-bold bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-100">
                                      {count} 待办
                                    </span>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleDeleteCategory(cat.id, cat.name)}
                                  className="p-1 text-slate-400 hover:text-rose-600 hover:bg-white rounded-lg transition-colors cursor-pointer"
                                  title="删除此分类"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}

                  {/* Sub-Tab 2: Filter Tasks by Tag */}
                  {managementSubTab === 'filter' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-slate-700 flex items-center gap-1">
                          <Filter className="h-3.5 w-3.5 text-indigo-600" />
                          <span>选择要筛选的颜色标签：</span>
                        </span>
                        {modalFilterTagId && onFilterByTag && (
                          <button
                            type="button"
                            onClick={() => {
                              if (modalFilterTagId === 'all') {
                                onFilterByTag('all');
                              } else {
                                onFilterByTag(`custom:${modalFilterTagId}`);
                              }
                              onClose();
                            }}
                            className="text-[10px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2 py-0.5 rounded-lg border border-indigo-200 transition-colors cursor-pointer"
                          >
                            在主界面筛选此标签 ↗
                          </button>
                        )}
                      </div>

                      {/* Tag Filter Pills */}
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setModalFilterTagId('all')}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                            modalFilterTagId === 'all'
                              ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                              : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          全部待办 ({tasks.length})
                        </button>

                        {activeCategories.map(cat => {
                          const isSelected = modalFilterTagId === cat.id;
                          const style = getCategoryColorClasses(cat.color);
                          const IconComp = getTaskTagIcon(cat.iconName || 'Folder');
                          const count = getTagTaskCount(cat);

                          return (
                            <button
                              key={`filter-pill-${cat.id}`}
                              type="button"
                              onClick={() => setModalFilterTagId(cat.id)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                                isSelected
                                  ? `${style.bgClass} ${style.textClass} ${style.borderClass} ring-2 ring-indigo-500 shadow-xs scale-102`
                                  : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              <IconComp className="h-3 w-3" />
                              <span>{cat.name}</span>
                              <span className="text-[10px] font-mono px-1 py-0.2 rounded bg-black/5 font-bold">
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Filtered Tasks Preview List */}
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {filteredModalTasks.length === 0 ? (
                          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/60 text-center text-xs text-slate-400">
                            {modalFilterTagId ? '选定标签下暂无关联待办任务' : '请点击上方标签进行筛选查看'}
                          </div>
                        ) : (
                          filteredModalTasks.map(t => (
                            <div
                              key={t.id}
                              className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-all ${
                                t.id === formData.id
                                  ? 'bg-indigo-50 border-indigo-300 ring-1 ring-indigo-400'
                                  : 'bg-white hover:bg-slate-50 border-slate-200/80 shadow-2xs'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                                    t.is_completed ? 'bg-slate-100 text-slate-500' : 'bg-emerald-50 text-emerald-700'
                                  }`}>
                                    {t.is_completed ? '已完成' : '待办'}
                                  </span>
                                  <span className="text-xs font-bold text-slate-800 truncate">
                                    {t.title}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                  截止：{t.deadline} {t.subtasks && t.subtasks.length > 0 && `· ${t.subtasks.length}个子步骤`}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  onSelectTask?.(t);
                                }}
                                className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-bold border border-indigo-200 cursor-pointer shrink-0"
                              >
                                载入编辑
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                </div>
              )}
            </div>

            {/* Quick Tag Selector Chips (Original System Rules) */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-bold text-slate-700">系统预设标签</label>
                <span className="text-[10px] text-slate-400 font-medium">点击可快捷切换或覆盖</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TASK_TAG_RULES.map(rule => {
                  const isSelected = autoTag.label === rule.label;
                  const RuleIcon = getTaskTagIcon(rule.iconName);
                  return (
                    <button
                      key={rule.id}
                      type="button"
                      onClick={() => handleCategorySelect(rule.category)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                        isSelected
                          ? `${rule.bgClass} ${rule.textClass} ${rule.borderClass} ring-2 ring-indigo-400/40 shadow-xs scale-102`
                          : 'bg-white/50 hover:bg-white/80 text-slate-600 border-white/80'
                      }`}
                    >
                      <RuleIcon className="h-3.5 w-3.5" />
                      <span>{rule.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">系统底层类别</label>
                <select
                  value={formData.category || 'homework'}
                  onChange={e => handleCategorySelect(e.target.value as TaskCategory)}
                  className="w-full px-3.5 py-2.5 border border-white/90 rounded-2xl bg-white/70 backdrop-blur-md font-bold text-slate-800 shadow-2xs cursor-pointer"
                >
                  <option value="homework">课程作业</option>
                  <option value="exam">考试复习</option>
                  <option value="campus">校园事务</option>
                  <option value="personal">个人规划</option>
                  <option value="project">创新项目</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">优先级</label>
                <select
                  value={formData.priority || 'medium'}
                  onChange={e => setFormData({ ...formData, priority: e.target.value as TaskPriority })}
                  className="w-full px-3.5 py-2.5 border border-white/90 rounded-2xl bg-white/70 backdrop-blur-md font-bold text-slate-800 shadow-2xs cursor-pointer"
                >
                  <option value="high">🔥 紧急重要 (高)</option>
                  <option value="medium">⚡ 标准任务 (中)</option>
                  <option value="low">🌱 稍后处理 (低)</option>
                </select>
              </div>
            </div>

            {/* Associated Course & Project Tag */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">关联课程 (可选)</label>
                <select
                  value={formData.course_id || ''}
                  onChange={e => {
                    const cId = e.target.value;
                    const found = courses.find(c => c.id === cId);
                    setFormData({
                      ...formData,
                      course_id: cId,
                      course_name: found ? found.course_name : '',
                    });
                  }}
                  className="w-full px-3.5 py-2.5 border border-white/90 rounded-2xl bg-white/70 backdrop-blur-md font-medium text-slate-800 shadow-2xs cursor-pointer"
                >
                  <option value="">-- 无关联课程 --</option>
                  {courses.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.course_name} ({c.teacher})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">项目标识 / 组别标签 (可选)</label>
                <input
                  type="text"
                  value={formData.project_tag || ''}
                  onChange={e => setFormData({ ...formData, project_tag: e.target.value })}
                  placeholder="例如：挑战杯团队、智能车竞赛"
                  className="w-full px-3.5 py-2.5 border border-white/90 rounded-2xl bg-white/70 backdrop-blur-md font-medium text-slate-800 shadow-2xs"
                />
              </div>
            </div>

            <TaskDeadlineFields deadline={deadline} />

            {/* 4.35 Weekly Goal Flag Checkbox */}
            <div className="p-3.5 rounded-2xl bg-white/70 border border-slate-200/80 shadow-2xs flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isWeeklyGoal}
                  onChange={e => setIsWeeklyGoal(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer h-4 w-4"
                />
                <div className="flex items-center gap-1.5">
                  <Target className={`h-4 w-4 ${isWeeklyGoal ? 'text-indigo-600' : 'text-slate-400'}`} />
                  <span className="font-black text-slate-800 text-xs">
                    标记为本周重点目标 (Weekly Goal)
                  </span>
                </div>
              </label>
              {isWeeklyGoal && (
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 border border-indigo-500/25">
                  已加入周目标看板
                </span>
              )}
            </div>

            <TaskRecurrenceFields recurrence={recurrence} deadline={deadlinePreview} />

            {/* 4.45. Embedded Focus Timer Card & 7-Day Focus History */}
            <div className="pt-2 space-y-3">
              <TaskFocusTimerCard
                task={task}
                taskTitle={formData.title || ''}
                taskDescription={formData.description}
                taskCategory={formData.category}
                taskPriority={formData.priority}
                courseName={
                  courses.find(c => c.id === formData.course_id)?.course_name ||
                  formData.course_name
                }
                subtasksCount={subtasks.length}
                onCompleteSession={handleTimerSessionComplete}
                onExpandToFullScreen={onStartTaskFocus ? handleExpandFocus : undefined}
                focusReminderEnabled={focusReminderEnabled}
                onToggleFocusReminder={setFocusReminderEnabled}
              />
              <Suspense fallback={<LoadingContent />}>
                <TaskFocusHistoryChart
                  task={task}
                  taskTitle={formData.title || ''}
                  courseName={
                    courses.find(c => c.id === formData.course_id)?.course_name ||
                    formData.course_name
                  }
                  priority={formData.priority}
                  deadline={deadlinePreview}
                  isCompleted={formData.is_completed}
                  subtasks={subtasks}
                  refreshTrigger={focusHistoryRefreshKey}
                />
              </Suspense>
            </div>

            <TaskSubtaskFields editor={subtaskEditor} />

            {/* Description */}
            <div>
              <label className="block font-bold text-slate-700 mb-1.5">补充说明与要点</label>
              <textarea
                rows={2}
                value={formData.description || ''}
                onChange={e => setFormData({ ...formData, description: e.target.value })}
                placeholder="记录具体作业题目要求、提交方式等..."
                className="w-full px-4 py-2.5 border border-white/90 rounded-2xl bg-white/70 backdrop-blur-md focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 shadow-2xs font-medium text-slate-900"
              />
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/60 bg-white/90 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
            {task ? (
              <button
                type="button"
                onClick={async () => {
                  const res = await copyTaskShareLink(task);
                  if (res.success) {
                    setIsLinkCopied(true);
                    setTimeout(() => setIsLinkCopied(false), 3000);
                  }
                }}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all border cursor-pointer active:scale-95 ${
                  isLinkCopied
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-300 shadow-xs'
                    : 'bg-white/80 hover:bg-white text-slate-700 hover:text-indigo-700 border-slate-200/80 shadow-2xs'
                }`}
                title="复制此待办的分享专属链接，发给同学打开即可直接导入"
              >
                {isLinkCopied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Share2 className="h-3.5 w-3.5 text-indigo-600" />}
                <span>{isLinkCopied ? '已复制分享链接！' : '复制分享链接'}</span>
              </button>
            ) : <div />}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-100/60 font-bold cursor-pointer transition-colors"
              >
                取消
              </button>
              <button
                type="submit" disabled={saving}
                className="min-h-11 px-5 py-2.5 disabled:opacity-60 rounded-2xl bg-linear-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-black cursor-pointer flex items-center gap-1.5 shadow-md shadow-indigo-500/25 border border-white/30 transition-all active:scale-95"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? '正在保存…' : '保存待办'}</span>
              </button>
            </div>
          </div>
        </form>

      </div>
    </div>
  );
};

export default TaskModal;
