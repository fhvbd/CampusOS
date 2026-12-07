import { addCampusDays, campusDate, campusTime, campusDeadlineDate, normalizeCampusDeadline, utcDate } from './campusClock';
import { UserProfile, Task } from '../types';
import { PomodoroHistoryService, PomodoroHistoryRecord, getEfficiencyRating } from '../services/pomodoroHistory';
import { calculateLevelInfo } from './levelSystem';

export interface StudyExportItem {
  id: string;
  taskId?: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  subject: string;
  durationMinutes: number;
  xpEarned: number;
  completedTasks: string[];
  efficiencyScore?: number;
  ratingLabel: string;
  type: 'pomodoro_session' | 'task_completion';
  notes?: string;
}

export interface StudyExportSummary {
  totalFocusMinutes: number;
  totalFocusSessions: number;
  totalFocusHours: string;
  totalXpGains: number;
  completedTasksCount: number;
  averageEfficiency: number | null;
  totalRecordsCount: number;
  dateRangeLabel: string;
}

/**
 * Aggregate all study session data (Pomodoro focus sessions + completed tasks)
 */
export function getAggregatedStudyData(
  tasks: Task[] = [],
  range: '7days' | '30days' | 'all' = '30days',
  history: readonly PomodoroHistoryRecord[] = PomodoroHistoryService.getHistory(),
): { items: StudyExportItem[]; summary: StudyExportSummary } {
  const today = campusDate();
  const cutoff = range === '7days' ? addCampusDays(today, -6) : range === '30days' ? addCampusDays(today, -29) : null;
  const inRange = (date: string) => !cutoff || (date >= cutoff && date <= today);
  const sessions = history.filter(record => inRange(record.date));
  const completed = tasks.filter(task => task.is_completed)
    .map(task => ({ task, date: task.completed_at ? campusDate(new Date(task.completed_at)) :
      campusDeadlineDate(task.deadline) ?? campusDeadlineDate(task.created_at) ?? today }))
    .filter(item => inRange(item.date));
  const items: StudyExportItem[] = sessions.map(record => ({
    id: record.id,
    taskId: record.taskId,
    date: record.date,
    time: record.time,
    subject: record.subject,
    durationMinutes: record.durationMinutes,
    xpEarned: 0,
    completedTasks: record.completedTasks,
    efficiencyScore: record.efficiencyScore,
    ratingLabel: record.efficiencyScore === undefined ? '未评分' : getEfficiencyRating(record.efficiencyScore).label,
    type: 'pomodoro_session',
    notes: record.summaryText || record.aiEncouragement,
  }));
  for (const { task, date } of completed) {
    items.push({
      id: `task_${task.id}`,
      taskId: task.id,
      date,
      time: task.completed_at ? campusTime(new Date(task.completed_at)) : normalizeCampusDeadline(task.deadline)?.slice(11, 16) || '',
      subject: task.title,
      durationMinutes: 0,
      xpEarned: task.completion_reward_xp ?? 0,
      completedTasks: [task.title],
      ratingLabel: '待办完成',
      type: 'task_completion',
      notes: task.notes,
    });
  }
  items.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  const totalFocusMinutes = sessions.reduce((total, record) => total + record.durationMinutes, 0);
  const scores = sessions.flatMap(record => record.efficiencyScore === undefined ? [] : [record.efficiencyScore]);
  return { items, summary: {
    totalFocusMinutes,
    totalFocusSessions: sessions.length,
    totalFocusHours: (totalFocusMinutes / 60).toFixed(1),
    totalXpGains: completed.reduce((total, { task }) => total + (task.completion_reward_xp ?? 0), 0),
    completedTasksCount: completed.length,
    averageEfficiency: scores.length ? Math.round(scores.reduce((total, score) => total + score, 0) / scores.length) : null,
    totalRecordsCount: items.length,
    dateRangeLabel: range === '7days' ? '最近 7 天' : range === '30days' ? '最近 30 天' : '全部记录',
  } };
}

export function formatStudyMarkdown(items: StudyExportItem[], summary: StudyExportSummary) {
  const cell = (value: string) => value.replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
  return [
    '# CampusOS 学业专注与待办报告',
    '',
    `- 统计区间：${summary.dateRangeLabel}`,
    `- 累计专注：${summary.totalFocusMinutes} 分钟 · ${summary.totalFocusSessions} 次`,
    `- 完成待办：${summary.completedTasksCount} 项 · ${summary.totalXpGains} XP`,
    '',
    '| 日期 | 时间 | 类型 | 主题 | 待办 ID | 专注分钟 |',
    '| --- | --- | --- | --- | --- | ---: |',
    ...items.map(item => `| ${item.date} | ${item.time} | ${item.type === 'pomodoro_session' ? '专注' : '完成待办'} | ${cell(item.subject)} | ${cell(item.taskId ?? '')} | ${item.durationMinutes} |`),
    '',
  ].join('\n');
}

export function exportStudyDataToMarkdown(items: StudyExportItem[], summary: StudyExportSummary) {
  const url = URL.createObjectURL(new Blob([formatStudyMarkdown(items, summary)], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `CampusOS_Study_Report_${campusDate()}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Export study session data as a CSV file with UTF-8 BOM
 */
export function exportStudyDataToCsv(
  items: StudyExportItem[],
  summary: StudyExportSummary,
  user?: UserProfile,
  filenamePrefix: string = 'CampusOS_学业专注与待办记录'
): void {
  const headers = [
    '记录序号',
    '日期',
    '时间',
    '学习科目 / 待办任务',
    '专注时长(分钟)',
    '获得经验(XP)',
    '已完成待办项',
    '心流效率评分',
    '心流状态评级',
    '记录类别',
    '学习复盘与心得'
  ];

  const rows = items.map((item, idx) => {
    const cleanSubject = `"${(item.subject || '').replace(/"/g, '""')}"`;
    const cleanCompleted = `"${(item.completedTasks.join('; ') || '').replace(/"/g, '""')}"`;
    const cleanNotes = `"${(item.notes || '').replace(/"/g, '""')}"`;
    const typeLabel = item.type === 'pomodoro_session' ? '番茄钟专注' : '独立待办攻坚';

    return [
      idx + 1,
      item.date,
      item.time,
      cleanSubject,
      item.durationMinutes,
      item.xpEarned,
      cleanCompleted,
      item.efficiencyScore,
      `"${item.ratingLabel}"`,
      `"${typeLabel}"`,
      cleanNotes
    ].join(',');
  });

  // Summary header block in CSV
  const summaryBlock = [
    `# CampusOS 智能校园操作系统 - 学业自习专注与待办完成度归档`,
    `# 导出学生: ${user?.username || '学生'} (学号: ${user?.student_id || '-'}) | 统计区间: ${summary.dateRangeLabel}`,
    `# 累计专注 ${summary.totalFocusMinutes} 分钟 / ${summary.totalFocusSessions} 次 | 累计XP +${summary.totalXpGains} | 完成待办 ${summary.completedTasksCount} 项 | 平均评分 ${summary.averageEfficiency ?? '无记录'}`,
    `# 导出时间: ${new Date().toISOString()}`,
    ''
  ].join('\r\n');

  const csvContent = summaryBlock + '\r\n' + headers.join(',') + '\r\n' + rows.join('\r\n');
  
  // Prepend UTF-8 BOM (\uFEFF) so Excel opens Chinese text correctly
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const dateStr = utcDate(new Date()).replace(/-/g, '');
  a.download = `${filenamePrefix}_${dateStr}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Export study session data as a high-fidelity PDF transcript report using Canvas + jsPDF
 */
export async function exportStudyDataToPdf(
  items: StudyExportItem[],
  summary: StudyExportSummary,
  user?: UserProfile,
  filenamePrefix: string = 'CampusOS_学业专注报告'
): Promise<void> {
  // Use high-resolution HTML5 Canvas to render full Chinese fonts crisply
  const canvas = document.createElement('canvas');
  const width = 1600;
  const height = 2260; // 1 : 1.4125 A4 proportion
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D rendering context not available');
  }

  // 1. Background (Pure clean paper gradient with subtle blue tint)
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, width, height);

  // Decorative soft top accent gradient
  const topGrad = ctx.createLinearGradient(0, 0, width, 0);
  topGrad.addColorStop(0, '#2563eb');
  topGrad.addColorStop(0.5, '#4f46e5');
  topGrad.addColorStop(1, '#7c3aed');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, width, 18);

  // 2. Header Area
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(60, 48, width - 120, 160, 24);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Logo Badge
  const badgeGrad = ctx.createLinearGradient(90, 80, 160, 150);
  badgeGrad.addColorStop(0, '#3b82f6');
  badgeGrad.addColorStop(1, '#6366f1');
  ctx.fillStyle = badgeGrad;
  ctx.beginPath();
  ctx.roundRect(90, 78, 90, 90, 20);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 36px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('OS', 135, 136);

  // Title & Subtitle
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 36px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('CampusOS 学业专注与待办攻坚归档报告', 205, 115);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 20px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('Academic Study Sessions & Productivity Transcript · 个人学业自律档案', 205, 152);

  // Timestamp badge on top-right
  ctx.fillStyle = '#f1f5f9';
  ctx.beginPath();
  ctx.roundRect(width - 440, 80, 350, 44, 12);
  ctx.fill();
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 16px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  const exportDate = utcDate(new Date());
  ctx.fillText(`归档生成日期：${exportDate}`, width - 265, 108);

  // 3. Student Profile Info Strip
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(60, 230, width - 120, 110, 20);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const levelInfo = calculateLevelInfo(user?.xp ?? 0);
  const studentMeta = [
    { label: '学生姓名', value: user?.username || '本机用户' },
    { label: '学号', value: user?.student_id || '—' },
    { label: '专业班级', value: [user?.major, user?.class_name].filter(Boolean).join(' · ') || '—' },
    { label: '当前等级', value: `Lv.${levelInfo.level} ${levelInfo.title}` },
    { label: '统计区间', value: summary.dateRangeLabel }
  ];

  ctx.textAlign = 'left';
  const metaColWidth = (width - 160) / studentMeta.length;
  studentMeta.forEach((item, i) => {
    const x = 90 + i * metaColWidth;
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(item.label, x, 268);

    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(item.value, x, 305);
  });

  // 4. Summary KPI 4-Cubes Block
  const kpiItems = [
    { label: '累计自习专注时长', value: `${summary.totalFocusMinutes} 分钟`, sub: `共 ${summary.totalFocusSessions} 次专注`, color: '#2563eb', bg: '#eff6ff' },
    { label: '累计获得学业 XP', value: `+${summary.totalXpGains} XP`, sub: `已达到 Lv.${levelInfo.level} 晋升要求`, color: '#d97706', bg: '#fffbeb' },
    { label: '攻坚完成待办项', value: `${summary.completedTasksCount} 项`, sub: '全科目课业及个人自律', color: '#059669', bg: '#ecfdf5' },
    { label: '平均心流效率得分', value: summary.averageEfficiency === null ? '无记录' : `${summary.averageEfficiency} 分`, sub: '按已评分的专注记录统计', color: '#7c3aed', bg: '#f5f3ff' }
  ];

  const kpiBoxWidth = (width - 120 - 3 * 24) / 4;
  kpiItems.forEach((kpi, idx) => {
    const x = 60 + idx * (kpiBoxWidth + 24);
    const y = 360;

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(x, y, kpiBoxWidth, 140, 20);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Top indicator pill
    ctx.fillStyle = kpi.bg;
    ctx.beginPath();
    ctx.roundRect(x + 16, y + 16, kpiBoxWidth - 32, 28, 8);
    ctx.fill();

    ctx.fillStyle = kpi.color;
    ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(kpi.label, x + 26, y + 36);

    // Big Value
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(kpi.value, x + 20, y + 94);

    // Subtitle
    ctx.fillStyle = '#64748b';
    ctx.font = '500 14px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(kpi.sub, x + 20, y + 124);
  });

  // 5. Table Title
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 24px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('学业自习专注与攻坚明细记录清单', 60, 545);

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`共 ${items.length} 条记录`, width - 60, 545);
  ctx.textAlign = 'left';

  // Table Container
  const tableTop = 565;
  const tableHeight = 1540;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(60, tableTop, width - 120, tableHeight, 20);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Table Header Row
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.roundRect(61, tableTop + 1, width - 122, 54, 20);
  ctx.fill();
  ctx.fillRect(61, tableTop + 30, width - 122, 25); // square bottom

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 16px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('日期与时间', 90, tableTop + 34);
  ctx.fillText('学习科目 / 攻坚任务', 300, tableTop + 34);
  ctx.fillText('时长', 840, tableTop + 34);
  ctx.fillText('获得 XP', 960, tableTop + 34);
  ctx.fillText('完成待办项', 1100, tableTop + 34);
  ctx.fillText('效率评分', 1390, tableTop + 34);

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: 'CampusOS Study Report', subject: `Focus: ${summary.totalFocusMinutes} min / ${summary.totalFocusSessions} sessions` });
  const rowHeight = 60;
  const pageSize = 23;
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const bodyStart = tableTop + 55;
  const blankBody = pageCount > 1 ? ctx.getImageData(0, bodyStart, width, height - bodyStart) : undefined;
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
    if (pageIndex && blankBody) {
      ctx.putImageData(blankBody, 0, bodyStart);
      pdf.addPage();
    }
    ctx.textAlign = 'left';
    const displayItems = items.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
    displayItems.forEach((item, rIdx) => {
      const y = tableTop + 55 + rIdx * rowHeight;

      // 交替行底色。
      if (rIdx % 2 === 1) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(62, y, width - 124, rowHeight);
      }

      // 行分隔线。
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(80, y + rowHeight);
      ctx.lineTo(width - 80, y + rowHeight);
      ctx.stroke();

      // 日期和时间。
      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(item.date, 90, y + 36);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(item.time, 195, y + 36);

      // 专注主题及关联待办。
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      const cleanSub = item.subject.length > 26 ? item.subject.slice(0, 25) + '...' : item.subject;
      ctx.fillText(cleanSub, 300, y + (item.taskId ? 26 : 36));
      if (item.taskId) {
        ctx.fillStyle = '#64748b';
        ctx.font = '12px monospace';
        ctx.fillText(item.taskId, 300, y + 44, 510);
      }

      // 专注分钟。
      ctx.fillStyle = '#2563eb';
      ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`${item.durationMinutes} min`, 840, y + 36);

      // 已记录的积分。
      ctx.fillStyle = '#d97706';
      ctx.font = 'bold 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`+${item.xpEarned} XP`, 960, y + 36);

      // 完成的待办摘要。
      ctx.fillStyle = '#475569';
      ctx.font = '500 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      const taskSummary = item.completedTasks.length > 0
        ? (item.completedTasks[0].length > 15 ? item.completedTasks[0].slice(0, 14) + '...' : item.completedTasks[0])
        : '-';
      ctx.fillText(taskSummary, 1100, y + 36);

      // 专注评分。
      const effX = 1390;
      const isPeak = (item.efficiencyScore ?? 0) >= 90;
      ctx.fillStyle = isPeak ? '#ecfdf5' : '#f5f3ff';
      ctx.beginPath();
      ctx.roundRect(effX, y + 16, 95, 28, 8);
      ctx.fill();

      ctx.fillStyle = isPeak ? '#059669' : '#7c3aed';
      ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(item.efficiencyScore === undefined ? '—' : `${item.efficiencyScore} 分`, effX + 22, y + 36);
    });

    const footerY = height - 80;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(60, footerY);
    ctx.lineTo(width - 60, footerY);
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '500 14px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('CampusOS 本机学业专注报告', 60, footerY + 36);
    ctx.textAlign = 'right';
    ctx.fillText(`第 ${pageIndex + 1} / ${pageCount} 页`, width - 60, footerY + 36);
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297);
  }

  const dateStr = utcDate(new Date()).replace(/-/g, '');
  pdf.save(`${filenamePrefix}_${dateStr}.pdf`);
}
