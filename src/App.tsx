import { showDeferredFeatures } from './lib/featureVisibility';
import { campusDate, getSemesterWeek, normalizeCampusDeadline } from './lib/campusClock';
import React, { useState, useEffect, lazy, Suspense } from 'react';
import { 
  TabType, 
  Course, 
  Notice, 
  Task, 
  UserProfile, 
  AppSettings,
  CustomTaskCategory 
} from './types';
import { LOCAL_STORAGE_STATUS_EVENT, getLocalStorageStatus } from './lib/localStorageStatus';
import { CampusAPI, LOCAL_SETTINGS_DEFAULT, LOCAL_USER_DEFAULT } from './services/api';
import { Header } from './components/Header';
import { Navigation } from './components/Navigation';
import { HomeTab } from './components/HomeTab';
import { PwaUpdateNotice } from './components/PwaUpdateNotice';
import { LoadingContent } from './components/LoadingContent';
import { GroupMessageTodoModal } from './components/GroupMessageTodoModal';
import { decodeSharedTask, SharedTaskPayload } from './lib/taskShare';
import { CheckCircle2 } from 'lucide-react';
import { repository } from './storage/repository';
import { useRepositoryValue } from './storage/useRepositoryValue';
import { detectTaskAutoTag } from './lib/taskTags';
import {
  getAccentTheme,
  applyAccentThemeCssVars,
  getGlassPreset,
  applyGlassPresetCssVars,
} from './lib/accentTheme';
import { NotificationManager } from './lib/notifications';
import { MilestoneUnlockToast } from './components/MilestoneUnlockToast';
import { PomodoroHistoryService, type FocusSessionIdentity } from './services/pomodoroHistory';
import {
  evaluateFocusMilestones,
  emitMilestoneUnlockToast,
  saveEquippedBadgeId,
  checkAndEmitNewlyUnlockedMilestones,
} from './lib/focusMilestones';
const BackupDialog = lazy(() => import('./components/BackupDialog').then(module => ({ default: module.BackupDialog })));
const SharedTaskPromptModal = lazy(() => import('./components/SharedTaskPromptModal').then(module => ({ default: module.SharedTaskPromptModal })));
const FocusModeView = lazy(() => import('./components/FocusModeView').then(module => ({ default: module.FocusModeView })));
const PwaModal = lazy(() => import('./components/PwaModal').then(module => ({ default: module.PwaModal })));
const CommandPalette = lazy(() => import('./components/CommandPalette').then(module => ({ default: module.CommandPalette })));
const SearchModal = lazy(() => import('./components/SearchModal').then(module => ({ default: module.SearchModal })));
const TaskModal = lazy(() => import('./components/TaskModal'));
const NoticeDetailModal = lazy(() => import('./components/NoticeDetailModal').then(module => ({ default: module.NoticeDetailModal })));
const CourseModal = lazy(() => import('./components/CourseModal').then(module => ({ default: module.CourseModal })));
const ProfileTab = lazy(() => import('./components/ProfileTab').then(module => ({ default: module.ProfileTab })));
const AIAssistantTab = lazy(() => import('./components/AIAssistantTab').then(module => ({ default: module.AIAssistantTab })));
const NoticeTab = lazy(() => import('./components/NoticeTab').then(module => ({ default: module.NoticeTab })));
const ScheduleTab = lazy(() => import('./components/ScheduleTab').then(module => ({ default: module.ScheduleTab })));

const NO_COURSES: Course[] = [];
const NO_NOTICES: Notice[] = [];
const NO_TASKS: Task[] = [];
const NO_CATEGORIES: CustomTaskCategory[] = [];

export function App() {
  const [currentTab, setCurrentTab] = useState<TabType>('home');
  const storedUser = useRepositoryValue('user', LOCAL_USER_DEFAULT);
  const user = React.useMemo(() => ({ ...LOCAL_USER_DEFAULT, ...storedUser }), [storedUser]);
  const courses = useRepositoryValue('courses', NO_COURSES);
  const notices = useRepositoryValue('notices', NO_NOTICES);
  const tasks = useRepositoryValue('tasks', NO_TASKS);
  const savedSettings = useRepositoryValue('settings', LOCAL_SETTINGS_DEFAULT);
  const storedSettings = React.useMemo(() => ({ ...LOCAL_SETTINGS_DEFAULT, ...savedSettings }), [savedSettings]);
  const [today, setToday] = useState(() => campusDate());
  const settings = { ...storedSettings, current_week: getSemesterWeek(storedSettings.semester_start_date, today)?.week ?? 0 };

  useEffect(() => {
    const updateDay = () => setToday(campusDate());
    const timer = window.setInterval(updateDay, 15_000);
    window.addEventListener('focus', updateDay);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', updateDay);
    };
  }, []);
  const customCategories = useRepositoryValue('customCategories', NO_CATEGORIES);

  // Modals state
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [deletedCourse, setDeletedCourse] = useState<Awaited<ReturnType<typeof CampusAPI.deleteCourse>> | null>(null);
  const [backupMode, setBackupMode] = useState<'export' | 'import' | null>(null);
  const [isCourseModalOpen, setIsCourseModalOpen] = useState(false);

  const [selectedNotice, setSelectedNotice] = useState<Notice | null>(null);
  const [isNoticeModalOpen, setIsNoticeModalOpen] = useState(false);

  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);

  const [isGroupMessageModalOpen, setIsGroupMessageModalOpen] = useState(false);
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isPwaModalOpen, setIsPwaModalOpen] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [focusingTaskId, setFocusingTaskId] = useState<string | null>(null);

  // Active Tag Filter synced with HomeTab and TaskModal
  const [homeTagFilter, setHomeTagFilter] = useState<string>('all');

  // Shared task prompt state for received share links (?share_task=...)
  const [sharedTaskToPrompt, setSharedTaskToPrompt] = useState<SharedTaskPayload | null>(null);

  // Check for shared task in URL parameters on mount or hash change
  useEffect(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      let shareParam = urlParams.get('share_task');
      if (!shareParam && window.location.hash.includes('share_task=')) {
        const hashMatch = window.location.hash.match(/share_task=([^&]+)/);
        if (hashMatch) shareParam = hashMatch[1];
      }

      if (shareParam) {
        const decoded = decodeSharedTask(shareParam);
        if (decoded) {
          setSharedTaskToPrompt(decoded);
        }
      }
    } catch (e) {
      console.warn('Failed to parse share_task URL parameter', e);
    }
  }, []);

  // Toast Notification state
  const [toastMessage, setToastMessage] = useState<{ text: string; type?: 'success' | 'info' } | null>(null);

  const showToast = (text: string, type: 'success' | 'info' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 3000);
  };

  useEffect(() => {
    const handleWriteFailure = () => {
      const { error } = getLocalStorageStatus();
      if (error) {
        setToastMessage({ text: error, type: 'info' });
      }
    };
    window.addEventListener(LOCAL_STORAGE_STATUS_EVENT, handleWriteFailure);
    return () => window.removeEventListener(LOCAL_STORAGE_STATUS_EVENT, handleWriteFailure);
  }, []);

  // Initial Load from API / Storage
  // Keyboard shortcut Ctrl+K for search, Ctrl+P for Command Palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchModalOpen(prev => !prev);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setIsCommandPaletteOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // 2-Hour Due Task Desktop Notification Auto-Check Engine (Browser Notification API)
  useEffect(() => {
    if (settings.notification_alert === false) return;

    const runCheck = () => {
      const { notifiedCount } = NotificationManager.checkAndNotifyDueTasks(
        tasks,
        (task) => {
          setSelectedTask(task);
          setIsTaskModalOpen(true);
        }
      );
      if (notifiedCount > 0) {
        showToast(`⏰ 已向系统桌面推送 ${notifiedCount} 项即将在 2 小时内截止的待办提醒！`, 'info');
      }
    };

    // Immediate check
    runCheck();

    // Check periodically every 60 seconds
    const interval = setInterval(runCheck, 60000);
    return () => clearInterval(interval);
  }, [tasks, settings.notification_alert]);

  // Handlers
  const handleReloadLocalData = async () => {
    await repository.refresh();
    showToast('已重新读取本机数据', 'info');
  };

  const handleSaveCourse = async (course: Course) => {
    await CampusAPI.saveCourse(course, selectedCourse ?? undefined);

    showToast(`课程《${course.course_name}》已成功保存`);
  };

  const handleDeleteCourse = async (courseId: string) => {
    const impact = await CampusAPI.previewCourseDeletion(courseId);
    const message = `删除课程将解除 ${impact.taskIds.length} 项待办、${impact.categoryIds.length} 个分类的课程关联，并移除 ${Object.keys(impact.overrides).length} 条改期。待办和分类会保留，可撤销删除。`;
    if (!window.confirm(message)) return;
    setDeletedCourse(await CampusAPI.deleteCourse(courseId, impact));
    setIsCourseModalOpen(false);
  };

  const handleToggleNoticeStar = async (noticeId: string) => {
    const updated = await CampusAPI.toggleNoticeStar(noticeId);

    const n = updated.find(item => item.id === noticeId);
    showToast(n?.is_starred ? '已加入收藏列表' : '已取消收藏');
  };

  const handleToggleNoticeRead = async (noticeId: string) => {
    await CampusAPI.toggleNoticeRead(noticeId);

  };

  const handleConvertNoticeToTask = async (notice: Notice) => {
    try {
      const { task, created } = await CampusAPI.convertNoticeToTask(notice.id);
      showToast(created ? `已加入待办「${task.title}」` : `已有待办「${task.title}」`, created ? 'success' : 'info');
    } catch {
      showToast('通知转待办失败，请重新读取后重试', 'info');
    }
  };

  const handleToggleTask = async (taskId: string) => {
    const task = tasks.find(item => item.id === taskId);
    if (!task) return;
    let result;
    try {
      result = await CampusAPI.setTaskCompleted(taskId, !task.is_completed, task.completion_revision ?? 0);
    } catch { return; }
    if (!result) return;
    if (!result.award) {
      showToast('已撤销完成并收回本期积分');
      return;
    }
    const { award, next } = result;
    const progress = award.leveledUp ? `，晋级 Lv.${award.newLevel}` : '';
    const recurrence = next ? `，下期 ${next.deadline} 截止` : '';
    showToast(`完成待办，获得 +${award.gainedXp} XP${progress}${recurrence}`);
    const history = PomodoroHistoryService.getHistory();
    try {
      const unlocked = await checkAndEmitNewlyUnlockedMilestones(history);
      if (!unlocked.length && (award.leveledUp || result.task.priority === 'high')) {
        const { badges } = evaluateFocusMilestones(history);
        const badge = badges.find(item => item.id === 'deep_work_master' && item.isUnlocked) ?? badges.find(item => item.isUnlocked);
        if (badge) emitMilestoneUnlockToast(badge);
      }
    } catch { /* 里程碑写入失败，已完成的待办仍有效。 */ }
  };

  const handleSaveTask = async (task: Task, original?: Task, focusMinutes?: number, session?: FocusSessionIdentity) => {
    await CampusAPI.saveTask(task, original, focusMinutes, session);

    showToast(focusMinutes ? '专注记录已保存到本机' : '待办已保存到本机');
  };

  const handleConfirmImportSharedTask = async (shared: SharedTaskPayload) => {
    const newTask: Task = {
      id: `task_shared_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: shared.title,
      description: shared.description || '',
      category: shared.category || 'homework',
      priority: shared.priority || 'medium',
      deadline: shared.deadline || `${campusDate()} 23:59`,
      is_completed: false,
      course_id: shared.course_id || '',
      course_name: shared.course_name || '',
      created_at: campusDate(),
      estimated_hours: shared.estimated_hours,
      notes: shared.notes || '',
      auto_tag_label: shared.auto_tag_label,
      auto_tag_icon: shared.auto_tag_icon,
      tags: shared.tags || [],
      subtasks: shared.subtasks,
    };

    try { await handleSaveTask(newTask); } catch { return; }
    setSharedTaskToPrompt(null);
    showToast(`✅ 已成功将同学分享的待办《${shared.title.slice(0, 14)}...》添加至您的学业日程！`);

    // Clean up URL query parameter without page reload
    try {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    } catch (e) {
      // ignore
    }
  };

  const handleDismissSharedTask = () => {
    setSharedTaskToPrompt(null);
    try {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    } catch (e) {
      // ignore
    }
  };

  const handleReorderTasks = async (reorderedTasks: Task[]) => {
    await CampusAPI.reorderTasks(reorderedTasks);

    showToast('📌 高优待办排序已保存');
  };

  const handleAddTaskFromAI = async (title: string, deadline?: string) => {
    const finalTitle = title;
    const autoTag = detectTaskAutoTag(finalTitle, 'personal');

    const newTask: Task = {
      id: `t_${Date.now()}`,
      title: finalTitle,
      category: autoTag.category || 'personal',
      priority: 'high',
      deadline: normalizeCampusDeadline(deadline ?? '') ?? campusDate(),
      is_completed: false,
      created_at: campusDate(),
      auto_tag_label: autoTag.label,
      auto_tag_icon: autoTag.iconName,
    };
    await CampusAPI.saveTask(newTask);

    showToast('待办已保存到本机');
  };

  const handleUpdateUser = async (updatedFields: Partial<UserProfile>, original?: Partial<UserProfile>) => {
    await CampusAPI.updateUserProfile(updatedFields, original);

    showToast('个人信息与校园卡已更新');
  };

  const handleUpdateSettings = async (updatedFields: Partial<AppSettings>) => {
    await CampusAPI.saveSettings(updatedFields);

    showToast('系统设置已更新');
  };

  const handleSaveCustomCategory = async (category: CustomTaskCategory) => {
    await CampusAPI.saveCustomTaskCategory(category);

    showToast(`分类「${category.name}」已保存`);
  };

  const handleDeleteCustomCategory = async (categoryId: string) => {
    await CampusAPI.deleteCustomTaskCategory(categoryId);

    showToast('分类已删除');
  };

  const handleResetData = async () => {
    try { await CampusAPI.resetAllData(); } catch { return; }

    showToast('已恢复为官方初始演示数据集');
  };


  const currentAccent = getAccentTheme(settings.accent_color);
  const currentGlassPreset = getGlassPreset(settings.glass_preset);

  // Apply accent theme & Liquid Glass 2.0 optical preset CSS custom variables globally
  useEffect(() => {
    applyAccentThemeCssVars(currentAccent);
  }, [settings.accent_color]);

  useEffect(() => {
    applyGlassPresetCssVars(currentGlassPreset);
  }, [settings.glass_preset]);

  // Liquid Glass 2.0 Mouse-Follow Specular Spotlight tracker for .glass-panel-interactive
  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handlePointerMove = (e: PointerEvent) => {
      if (reduceMotion.matches) return;
      const target = (e.target as HTMLElement | null)?.closest?.(
        '.glass-panel-interactive'
      ) as HTMLElement | null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const x = Math.round(e.clientX - rect.left);
      const y = Math.round(e.clientY - rect.top);
      target.style.setProperty('--mouse-x', `${x}px`);
      target.style.setProperty('--mouse-y', `${y}px`);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', handlePointerMove);
  }, []);

  const unreadNoticeCount = notices.filter(n => !n.is_read).length;
  const pendingTaskCount = tasks.filter(t => !t.is_completed).length;

  const handleStartTaskFocus = async (task: Task) => {
    try {
      if (!tasks.some(item => item.id === task.id)) await CampusAPI.saveTask(task);
      setFocusingTaskId(task.id);
      setIsFocusMode(true);
      showToast(`已为待办「${task.title}」开启番茄钟`);
    } catch { /* 保持当前页面，等待用户重试。 */ }
  };

  return (
    <div 
      className="relative min-h-screen bg-slate-100/80 text-slate-900 flex flex-col font-sans overflow-x-hidden"
      data-accent-theme={currentAccent.id}
    >
      
      {/* Background Liquid Ambient Mesh Glow Orbs (Dynamic Theme Responsive) */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        {/* Orb 1: Top Left */}
        <div className={`absolute -top-32 -left-32 w-96 h-96 rounded-full bg-linear-to-br ${currentAccent.orbs.orb1} blur-3xl animate-orb-1 transition-all duration-700`} />
        {/* Orb 2: Center Right */}
        <div className={`absolute top-1/4 -right-24 w-[32rem] h-[32rem] rounded-full bg-linear-to-bl ${currentAccent.orbs.orb2} blur-3xl animate-orb-2 transition-all duration-700`} />
        {/* Orb 3: Bottom Left */}
        <div className={`absolute bottom-12 -left-20 w-[28rem] h-[28rem] rounded-full bg-linear-to-tr ${currentAccent.orbs.orb3} blur-3xl animate-orb-3 transition-all duration-700`} />
        {/* Orb 4: Bottom Center */}
        <div className={`absolute -bottom-20 right-1/3 w-80 h-80 rounded-full bg-linear-to-t ${currentAccent.orbs.orb4} blur-3xl transition-all duration-700`} />
      </div>

      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:p-3">跳到主内容</a>

      {/* 顶部导航 */}
      <Header
        user={user}
        settings={settings}
        unreadNoticeCount={unreadNoticeCount}
        pendingTaskCount={pendingTaskCount}
        onOpenSearch={() => setIsSearchModalOpen(true)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenPwaModal={() => setIsPwaModalOpen(true)}
        onOpenProfile={() => setCurrentTab('profile')}
        onOpenNotice={() => setCurrentTab('notice')}
        isFocusMode={isFocusMode}
        onToggleFocusMode={() => {
          setIsFocusMode(prev => {
            const next = !prev;
            if (next) {
              showToast('🧘 已进入沉浸专注模式：导航已收起，仅显示待办与番茄钟');
            } else {
              showToast('已退出专注模式，已恢复全局多维视图');
            }
            return next;
          });
        }}
      />

      <PwaUpdateNotice />

      {/* Main Navigation (Desktop Top Bar & Mobile Bottom) - Collapsed when Focus Mode is Active */}
      {!isFocusMode && (
        <Navigation
          currentTab={currentTab}
          onSelectTab={setCurrentTab}
          unreadNoticeCount={unreadNoticeCount}
          pendingTaskCount={pendingTaskCount}
          settings={settings}
          tasks={tasks}
        />
      )}

      {/* Main Content Area - Generous Breathing Room */}
      <main id="main-content" tabIndex={-1} className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 sm:py-10">
        <Suspense fallback={<LoadingContent />}>
        {isFocusMode ? (
          <FocusModeView
            tasks={tasks}
            courses={courses}
            settings={settings}
            initialTaskId={focusingTaskId}
            onToggleTask={handleToggleTask}
            onSaveTask={handleSaveTask}
            onExitFocusMode={() => {
              setIsFocusMode(false);
              setFocusingTaskId(null);
              showToast('已退出专注模式，已恢复全局视图');
            }}
            onAskAI={() => {
              setIsFocusMode(false);
              setCurrentTab('ai');
            }}
            onNavigateTab={tab => {
              setIsFocusMode(false);
              setCurrentTab(tab);
            }}
          />
        ) : (
          <>
            {currentTab === 'home' && (
          <HomeTab
            user={user}
            settings={settings}
            courses={courses}
            notices={notices}
            tasks={tasks}
            onNavigateTab={setCurrentTab}
            onSelectCourse={c => {
              setSelectedCourse(c);
              setIsCourseModalOpen(true);
            }}
            onSelectNotice={n => {
              setSelectedNotice(n);
              setIsNoticeModalOpen(true);
            }}
            onToggleTask={handleToggleTask}
            onOpenAddTask={() => {
              setSelectedTask(null);
              setIsTaskModalOpen(true);
            }}
            onOpenAddCourse={() => {
              setSelectedCourse(null);
              setIsCourseModalOpen(true);
            }}
            onAskAI={prompt => {
              setCurrentTab('ai');
            }}
            onOpenGroupMessageTodo={() => setIsGroupMessageModalOpen(true)}
            customCategories={customCategories}
            onReorderTasks={handleReorderTasks}
            onSelectTask={t => {
              setSelectedTask(t);
              setIsTaskModalOpen(true);
            }}
            onSaveTask={handleSaveTask}
            onStartTaskFocus={handleStartTaskFocus}
            showToast={showToast}
          />
        )}

        {currentTab === 'schedule' && (
          <ScheduleTab
            courses={courses}
            settings={settings}
            tasks={tasks}
            onSelectCourse={c => {
              setSelectedCourse(c);
              setIsCourseModalOpen(true);
            }}
            onSelectTask={t => {
              setSelectedTask(t);
              setIsTaskModalOpen(true);
            }}
            onOpenAddCourse={() => {
              setSelectedCourse(null);
              setIsCourseModalOpen(true);
            }}
            onAskAIForStudyPlan={() => {
              setCurrentTab('ai');
            }}
            onSaveTask={handleSaveTask}
          />
        )}

        {currentTab === 'notice' && (
          <NoticeTab
            notices={notices}
            onSelectNotice={n => {
              setSelectedNotice(n);
              setIsNoticeModalOpen(true);
            }}
            onToggleStar={handleToggleNoticeStar}
            onToggleRead={handleToggleNoticeRead}
            onConvertNoticeToTask={handleConvertNoticeToTask}
          />
        )}

        {currentTab === 'ai' && (
          <AIAssistantTab
            courses={courses}
            tasks={tasks}
            onAddTaskFromAI={handleAddTaskFromAI}
          />
        )}

        {currentTab === 'profile' && (
          <ProfileTab
            user={user}
            settings={settings}
            courses={courses}
            tasks={tasks}
            notices={notices}
            onUpdateUser={handleUpdateUser}
            onUpdateSettings={handleUpdateSettings}
            onResetData={handleResetData}
            onOpenBackup={setBackupMode}
            onOpenPwaModal={() => setIsPwaModalOpen(true)}
            onNavigateTab={setCurrentTab}
          />
        )}
          </>
        )}
        </Suspense>
      </main>

      <Suspense fallback={<LoadingContent floating />}>
        {/* Global Modals */}
        {isCourseModalOpen && (
          <CourseModal
            course={selectedCourse}
            isOpen={isCourseModalOpen}
            onClose={() => setIsCourseModalOpen(false)}
            onSave={handleSaveCourse}
            onDelete={handleDeleteCourse}
          />
        )}

        {isNoticeModalOpen && (
          <NoticeDetailModal
            notice={selectedNotice && (notices.find(notice => notice.id === selectedNotice.id) ?? selectedNotice)}
            isOpen={isNoticeModalOpen}
            onClose={() => setIsNoticeModalOpen(false)}
            onToggleStar={handleToggleNoticeStar}
            onToggleRead={handleToggleNoticeRead}
            onConvertToTask={handleConvertNoticeToTask}
          />
        )}

        {isTaskModalOpen && (
          <TaskModal
            task={selectedTask}
            courses={courses}
            tasks={tasks}
            isOpen={isTaskModalOpen}
            onClose={() => setIsTaskModalOpen(false)}
            onSave={(task, duration, session) => handleSaveTask(task, selectedTask ?? undefined, duration, session)}
            customCategories={customCategories}
            onSaveCustomCategory={handleSaveCustomCategory}
            onDeleteCustomCategory={handleDeleteCustomCategory}
            onSelectTask={t => setSelectedTask(t)}
            onFilterByTag={tagId => {
              setHomeTagFilter(tagId);
              setCurrentTab('home');
              setIsTaskModalOpen(false);
              showToast('🏷️ 已切换至主界面并按选定标签筛选待办');
            }}
            onStartTaskFocus={handleStartTaskFocus}
          />
        )}

        {isSearchModalOpen && (
          <SearchModal
            isOpen={isSearchModalOpen}
            onClose={() => setIsSearchModalOpen(false)}
            courses={courses}
            notices={notices}
            tasks={tasks}
            onSelectCourse={c => {
              setSelectedCourse(c);
              setIsCourseModalOpen(true);
            }}
            onSelectNotice={n => {
              setSelectedNotice(n);
              setIsNoticeModalOpen(true);
            }}
            onAskAI={query => {
              setCurrentTab('ai');
            }}
          />
        )}

        {/* Global Command Palette (Ctrl+P / Cmd+P) */}
        {isCommandPaletteOpen && (
          <CommandPalette
            isOpen={isCommandPaletteOpen}
            onClose={() => setIsCommandPaletteOpen(false)}
            onNavigateTab={tab => setCurrentTab(tab)}
            onOpenNewTask={() => {
              setSelectedTask(null);
              setIsTaskModalOpen(true);
            }}
            onOpenNewCourse={() => {
              setSelectedCourse(null);
              setIsCourseModalOpen(true);
            }}
            onOpenSearch={() => setIsSearchModalOpen(true)}
            onOpenPwaModal={() => setIsPwaModalOpen(true)}
            onReloadLocalData={handleReloadLocalData}
            onExportBackup={() => setBackupMode('export')}
            onOpenImport={() => setBackupMode('import')}
            onResetData={handleResetData}
            onTriggerAIPrompt={prompt => {
              setCurrentTab('ai');
            }}
            onOpenGroupMessageTodo={() => setIsGroupMessageModalOpen(true)}
          />
        )}

        {/* AI Group Message Todo Extractor Modal */}
        {showDeferredFeatures && <GroupMessageTodoModal
          isOpen={isGroupMessageModalOpen}
          onClose={() => setIsGroupMessageModalOpen(false)}
          onImportToTasks={async (task) => {
            await handleSaveTask(task);
          }}
          showToast={showToast}
        />}

        {isPwaModalOpen && <PwaModal isOpen onClose={() => setIsPwaModalOpen(false)} />}

        {/* Shared Task Recipient Prompt Modal */}
        {sharedTaskToPrompt && (
          <SharedTaskPromptModal
            sharedTask={sharedTaskToPrompt}
            isOpen={Boolean(sharedTaskToPrompt)}
            onConfirm={handleConfirmImportSharedTask}
            onClose={handleDismissSharedTask}
          />
        )}

        {backupMode && <BackupDialog key={backupMode} mode={backupMode} onClose={() => setBackupMode(null)} />}
      </Suspense>

      {/* Milestone Unlock Celebration Toast (Rich Badge Emblem Card + Chime + Quick Actions) */}
      <MilestoneUnlockToast
        equippedBadgeId={user.equipped_badge_id}
        onEquipBadge={async (badgeId) => {
          await saveEquippedBadgeId(badgeId);

          showToast('✨ 已佩戴新解锁的专注里程碑勋章！');
        }}
        onNavigateToProfile={() => {
          setIsFocusMode(false);
          setIsTaskModalOpen(false);
          setCurrentTab('profile');
        }}
      />


      {deletedCourse && (
        <div role="status" className="fixed bottom-24 md:bottom-20 right-4 z-50 flex gap-3 rounded-xl bg-white px-4 py-3 shadow-xl">
          <span>已删除课程「{deletedCourse.course.course_name}」</span>
          <button type="button" className="font-bold text-blue-700" onClick={async () => {
            try {
              await CampusAPI.restoreCourse(deletedCourse);
              setDeletedCourse(null);
              showToast('已恢复课程、改期和原有课程关联');
            } catch { /* 存储状态提示会显示失败原因。 */ }
          }}>撤销删除</button>
          <button type="button" aria-label="关闭删课提示" onClick={() => setDeletedCourse(null)}>关闭</button>
        </div>
      )}

      {/* Toast Alert Banner (Liquid Glass) */}
      {toastMessage && (
        <div className="fixed bottom-16 md:bottom-6 right-4 sm:right-6 z-50 glass-dark text-white text-xs font-semibold px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 border border-white/20 backdrop-blur-xl animate-in fade-in slide-in-from-bottom-3 duration-300">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toastMessage.text}</span>
        </div>
      )}

    </div>
  );
}
export default App;
