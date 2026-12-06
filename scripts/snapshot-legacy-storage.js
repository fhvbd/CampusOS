// 在旧版 CampusOS 页面同一来源的开发者工具控制台中运行整个脚本。
(() => {
  const origin = window.location.origin;
  const confirmed = window.confirm(
    `从 ${origin} 下载旧版 CampusOS 的 21 个存储键？文件可能包含个人资料、聊天和群消息原文。`,
  );
  if (!confirmed) return;

  const keys = [
    'campus_os_user_v1',
    'campus_os_courses_v1',
    'campus_os_notices_v1',
    'campus_os_tasks_v1',
    'campus_os_settings_v1',
    'campus_os_custom_categories_v1',
    'campus_os_month_calendar_event_overrides_v1',
    'campus_os_pomodoro_history_records_v1',
    'campus_os_pomodoro_stats_v2',
    'campus_os_daily_focus_goal_v1',
    'campus_os_equipped_milestone_badge_v1',
    'campus_os_simulated_milestone_unlocks_v1',
    'campus_os_acknowledged_milestones_v1',
    'campus_os_focus_ambient_bg_v1',
    'campus_os_focus_reminder_enabled',
    'campus_os_chat_v1',
    'campus_os_raw_group_messages_v1',
    'campus_os_ai_extracted_todos_v1',
    'campus_os_ai_rules_v1',
    'campus_os_todo_extraction_stats_v1',
    'campus_os_focus_leaderboard_v1',
  ];

  // 旧版直接保存徽章和背景编号，其余键可按 JSON 检查格式。
  const rawTextKeys = new Set([
    'campus_os_equipped_milestone_badge_v1',
    'campus_os_focus_ambient_bg_v1',
  ]);

  function classify(key, raw) {
    if (raw === null) return 'missing';
    if (rawTextKeys.has(key)) return 'raw-text';

    try {
      const value = JSON.parse(raw);
      if (value === null) return 'json-null';
      if (Array.isArray(value) && value.length === 0) return 'empty-array';
      return 'valid-json';
    } catch {
      return 'invalid-json';
    }
  }

  const exportedAt = new Date().toISOString();
  const storage = window.localStorage;
  const entries = Object.fromEntries(keys.map((key) => {
    const raw = storage.getItem(key);
    return [key, { status: classify(key, raw), raw }];
  }));
  const snapshot = { snapshotVersion: 1, exportedAt, origin, entries };
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `campusos-legacy-storage-${exportedAt.replaceAll(':', '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
})();
