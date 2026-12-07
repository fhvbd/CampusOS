import { chromium, expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Course, Notice, Task } from '../../src/types';

const task: Task = {
  id: 'phase2-task', title: '阶段二待办', category: 'homework', priority: 'medium', deadline: '2026-12-07 18:00',
  created_at: '2026-12-07', is_completed: false, is_recurring: true, recurrence_pattern: 'weekly',
};
const course: Course = {
  id: 'phase2-course', course_name: '阶段二课程', teacher: '老师', classroom: '101', building: '教学楼',
  day_of_week: 1, weeks: [1, 2], start_period: 1, period_count: 2, start_time: '08:00', end_time: '09:40',
  color: 'blue', credits: 2,
};
const notice: Notice = {
  id: 'phase2-notice', title: '阶段二通知', category: 'academic', category_name: '教务', source_department: '教务处',
  publish_time: '2026-12-07', summary: '报名', content: '报名', is_read: false, is_starred: false,
};

async function seedCore(page: Page) {
  await page.evaluate(async ({ task, course, notice }) => {
    const apiPath = '/src/services/api.ts';
    const { LOCAL_SETTINGS_DEFAULT } = await import(apiPath) as typeof import('../../src/services/api');
    const path = '/src/storage/repository.ts';
    const { repository } = await import(path) as typeof import('../../src/storage/repository');
    await repository.initialize();
    await repository.set('courses', [course]);
    await repository.set('notices', [notice]);
    await repository.set('customCategories', [{ id: 'custom-phase2', name: '阶段二分类' }]);
    await repository.set('tasks', [{ ...task, custom_category_id: 'custom-phase2', custom_category_name: '阶段二分类',
      course_id: course.id, course_name: course.course_name }, { ...task, id: 'second', title: '排在第二的待办' }]);
    await repository.set('settings', { ...LOCAL_SETTINGS_DEFAULT, semester_start_date: '2026-12-07' });
  }, { task, course, notice });
}

async function downloaded(page: Page, trigger: () => Promise<void>) {
  const download = page.waitForEvent('download');
  await trigger();
  const file = await download;
  return { name: file.suggestedFilename(), buffer: await readFile(await file.path()) };
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T03:00:00Z') });
  await page.context().route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
});

test('T5 两个标签页提交同一完成意图，撤销和重做保留已编辑的下期', async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto('/');
  const run = (tab: typeof page, desired: boolean, revision: number) => tab.evaluate(async ({ desired, revision, id }) => {
    const path = '/src/services/api.ts';
    const { CampusAPI } = await import(path) as typeof import('../../src/services/api');
    const repoPath = '/src/storage/repository.ts';
    const { repository } = await import(repoPath) as typeof import('../../src/storage/repository');
    await repository.initialize();
    await CampusAPI.setTaskCompleted(id, desired, revision);
  }, { desired, revision, id: task.id });
  await page.evaluate(async task => {
    const path = '/src/storage/repository.ts';
    const { repository } = await import(path) as typeof import('../../src/storage/repository');
    await repository.initialize();
    await repository.set('tasks', [task]);
  }, task);
  await Promise.all([run(page, true, 0), run(other, true, 0)]);
  await page.evaluate(async id => {
    const path = '/src/storage/repository.ts';
    const { repository } = await import(path) as typeof import('../../src/storage/repository');
    await repository.update('tasks', current => current!.map(item => item.id === id ? { ...item, priority: 'high' } :
      { ...item, title: '已编辑下期', deadline: '2026-12-18' }));
  }, task.id);
  await run(page, false, 1);
  await run(other, true, 0);
  const state = () => page.evaluate(async () => {
    const path = '/src/storage/repository.ts';
    const { repository } = await import(path) as typeof import('../../src/storage/repository');
    await repository.refresh();
    return [repository.get('user')?.xp, repository.get('tasks')];
  });
  expect(await state()).toEqual([0, expect.arrayContaining([expect.objectContaining({ id: task.id, is_completed: false })])]);
  await Promise.all([run(page, true, 2), run(other, true, 2)]);
  expect(await state()).toEqual([80, expect.arrayContaining([
    expect.objectContaining({ id: task.id, is_completed: true }),
    expect.objectContaining({ title: '已编辑下期', deadline: '2026-12-18' }),
  ])]);
  expect((await state())[1]).toHaveLength(2);
});

test('T6 单次改期保留后续课次，通知转待办防重，删课撤销恢复关联', async ({ page }) => {
  const result = await page.evaluate(async ({ task, course, notice }) => {
    const path = '/src/services/api.ts';
    const { CampusAPI, LOCAL_SETTINGS_DEFAULT } = await import(path) as typeof import('../../src/services/api');
    const repoPath = '/src/storage/repository.ts';
    const { repository } = await import(repoPath) as typeof import('../../src/storage/repository');
    const schedulePath = '/src/lib/courseOccurrences.ts';
    const { coursesOnDate, coursesInWeek, moveCourseOccurrence } = await import(schedulePath) as typeof import('../../src/lib/courseOccurrences');
    await repository.initialize();
    await repository.set('settings', { ...LOCAL_SETTINGS_DEFAULT, semester_start_date: '2026-12-07' });
    await repository.set('courses', [course]);
    await repository.set('notices', [notice]);
    await repository.set('tasks', [{ ...task, course_id: course.id, course_name: course.course_name }]);
    await moveCourseOccurrence(course.id, '2026-12-07', '2026-12-08', '2026-12-07');
    const overrides = repository.get('calendarOverrides')!;
    const moved = [coursesOnDate([course], overrides, '2026-12-07', '2026-12-07'),
      coursesOnDate([course], overrides, '2026-12-07', '2026-12-08'), coursesInWeek([course], overrides, '2026-12-07', 2)];
    const conversions = await Promise.all([CampusAPI.convertNoticeToTask(notice.id), CampusAPI.convertNoticeToTask(notice.id)]);
    const impact = await CampusAPI.previewCourseDeletion(course.id);
    const undo = await CampusAPI.deleteCourse(course.id, impact);
    const detached = repository.get('tasks')!.find(item => item.id === task.id);
    await CampusAPI.restoreCourse(undo);
    return { moved, conversions, impact, detached, restored: repository.get('tasks'), overrides: repository.get('calendarOverrides') };
  }, { task, course, notice });
  expect(result.moved).toEqual([[], [expect.objectContaining({ course, originalDate: '2026-12-07' })], [expect.objectContaining({ course, date: '2026-12-14' })]]);
  expect(result.conversions.map(item => item.created)).toEqual([true, false]);
  expect(result.conversions[0].task.id).toBe(result.conversions[1].task.id);
  expect(result.impact.taskIds).toEqual([task.id]);
  expect(result.detached?.course_id).toBeUndefined();
  expect(result.restored).toEqual(expect.arrayContaining([expect.objectContaining({ id: task.id, course_id: course.id })]));
  expect(Object.values(result.overrides!)).toHaveLength(1);
});

test('T7 报告只从真实历史统计专注分钟，且保留待办 ID', async ({ page }) => {
  const getData = () => page.evaluate(async () => {
    const path = '/src/lib/studyExport.ts';
    const { getAggregatedStudyData, formatStudyMarkdown } = await import(path) as typeof import('../../src/lib/studyExport');
    const repoPath = '/src/storage/repository.ts';
    const { repository } = await import(repoPath) as typeof import('../../src/storage/repository');
    await repository.initialize();
    const { items, summary } = getAggregatedStudyData(repository.get('tasks'), 'all');
    return { items, summary, md: formatStudyMarkdown(items, summary) };
  });
  expect((await getData()).summary).toMatchObject({ totalFocusMinutes: 0, totalFocusSessions: 0 });
  await page.evaluate(async task => {
    const path = '/src/services/api.ts';
    const { CampusAPI } = await import(path) as typeof import('../../src/services/api');
    await CampusAPI.saveTask(task, undefined, 25);
    await CampusAPI.saveTask({ ...task, id: 'completed', is_completed: true, estimated_hours: 3 });
  }, task);
  await page.reload();
  const { items, summary, md } = await getData();
  expect(items.filter(item => item.type === 'pomodoro_session')).toEqual([expect.objectContaining({ taskId: task.id, durationMinutes: 25 })]);
  expect(summary).toMatchObject({ totalFocusMinutes: 25, totalFocusSessions: 1 });
  expect(md).toContain('25 分钟');
  expect(md).toContain(task.id);
});

test('T8 旧备份逐项合并，完整恢复配额失败回滚且保留本机快照', async ({ page }) => {
  const result = await page.evaluate(async ({ task, course, notice }) => {
    const apiPath = '/src/services/api.ts';
    const { CampusAPI, LOCAL_USER_DEFAULT, LOCAL_SETTINGS_DEFAULT } = await import(apiPath) as typeof import('../../src/services/api');
    const repoPath = '/src/storage/repository.ts';
    const { repository } = await import(repoPath) as typeof import('../../src/storage/repository');
    const path = '/src/services/backupService.ts';
    const { backupService, MAX_BACKUP_BYTES } = await import(path) as typeof import('../../src/services/backupService');
    await repository.initialize();
    await CampusAPI.saveTask(task, undefined, 25);
    await repository.set('customCategories', [{ id: 'local-cat', name: '本机分类' }]);
    await repository.set('courses', [course]);
    await repository.set('calendarOverrides', { [`course_${course.id}`]: { id: course.id, type: 'course', title: course.course_name,
      originalDate: '2026-12-07', newDate: '2026-12-08', movedAt: '2026-12-06T00:00:00.000Z' } });
    const privateKey = 'campus_os_chat_v1';
    localStorage.setItem(privateKey, '[{"id":"local-private","content":"本机私密记录"}]');
    const legacy = { version: '1.0.0', user: LOCAL_USER_DEFAULT, settings: LOCAL_SETTINGS_DEFAULT,
      courses: [], notices: [notice], tasks: [{ ...task, title: '文件待办' }] };
    const file = (data: unknown) => new Blob([JSON.stringify(data)]);
    const errors = [];
    for (const blob of [new Blob(['{"version":']), new Blob([' '.repeat(MAX_BACKUP_BYTES + 1)]), file({ version: '99.0.0' }), file({ version: '1.0.0' })]) {
      try { await backupService.preview(blob); } catch (error) { errors.push((error as Error).message); }
    }
    const old = await backupService.preview(file(legacy));
    await backupService.apply(old);
    await backupService.apply(await backupService.preview(file(legacy)));
    const merged = await backupService.create();
    const privateBackup = await backupService.create(true);
    const choose = await backupService.preview(file(legacy));
    if (choose.mode !== 'merge') throw new Error('旧文件应走合并');
    await backupService.apply(choose, new Set(choose.conflicts.map(item => item.key)));
    const beforeFailure = await backupService.create();
    const restore = await backupService.preview(file(merged));
    const put = IDBObjectStore.prototype.put;
    let quota = '';
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
      if (args[0].key === 'focusHistory') throw new DOMException('模拟配额失败', 'QuotaExceededError');
      return put.apply(this, args);
    };
    try { await backupService.apply(restore); } catch (error) { quota = (error as Error).message; }
    finally { IDBObjectStore.prototype.put = put; }
    const afterFailure = await backupService.create();
    await backupService.apply(restore);
    const restored = await backupService.create();
    const snapshot = repository.get('restoreSnapshot');
    const incomingPrivate = { ...privateBackup, privateData: { ...privateBackup.privateData, [privateKey]: '[{"id":"file-private"}]' } };
    await backupService.apply(await backupService.preview(file(incomingPrivate)));
    const unselectedPrivate = repository.readPrivate<{ id: string }[]>(privateKey, []);
    await backupService.apply(await backupService.preview(file(incomingPrivate)), new Set(), true);
    const selectedPrivate = repository.readPrivate<{ id: string }[]>(privateKey, []);
    return { errors, quota, merged, beforeFailure, afterFailure, restored, snapshot, privateBackup, unselectedPrivate, selectedPrivate,
      originalPrivate: localStorage.getItem(privateKey) };
  }, { task, course, notice });
  expect(result.errors).toEqual([expect.stringContaining('JSON'), expect.stringContaining('上限'), expect.stringContaining('99.0.0'), expect.stringContaining('缺少')]);
  expect(result.quota).toContain('配额');
  expect(result.merged.data).toMatchObject({ tasks: [{ title: task.title }], focusHistory: [{ durationMinutes: 25 }],
    customCategories: [{ id: 'local-cat' }], notices: [{ id: notice.id }], calendarOverrides: { [`course_${course.id}`]: { newDate: '2026-12-08' } } });
  expect(result.beforeFailure.data.tasks).toMatchObject([{ title: '文件待办' }]);
  expect(result.afterFailure.data).toEqual(result.beforeFailure.data);
  expect(result.snapshot?.data).toEqual(result.beforeFailure.data);
  expect(result.restored.data).toEqual(result.merged.data);
  expect(result.merged.privateItems).toEqual([]);
  expect(result.privateBackup.privateCounts.chat).toBe(1);
  expect(result.unselectedPrivate[0].id).toBe('local-private');
  expect(result.selectedPrivate[0].id).toBe('file-private');
  expect(result.originalPrivate).toContain('local-private');
});

test('T6 月历拖拽单次课，周课表次日可见，删课提示与撤销可操作', async ({ page }) => {
  await seedCore(page);
  await page.locator('#nav-desktop-schedule').click();
  await page.getByRole('button', { name: '月历与日程' }).click();
  const monday = page.locator('[data-calendar-date="2026-12-07"]');
  const tuesday = page.locator('[data-calendar-date="2026-12-08"]');
  await monday.getByText(course.course_name, { exact: true }).dragTo(tuesday);
  await expect(tuesday.getByText(course.course_name, { exact: true })).toBeVisible();
  await expect(monday.getByText(course.course_name, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '周课表' }).click();
  const moved = page.locator('[data-week-day="2"]').getByRole('button', { name: new RegExp(course.course_name) });
  await expect(moved).toBeVisible();
  await expect(page.locator('[data-week-day="1"]').getByRole('button', { name: new RegExp(course.course_name) })).toHaveCount(0);
  await moved.click();
  const prompt = page.waitForEvent('dialog');
  const deletion = page.getByRole('button', { name: '删除课程' }).click();
  const alert = await prompt;
  expect(alert.message()).toContain('解除 1 项待办');
  await alert.accept();
  await deletion;
  await expect(moved).toHaveCount(0);
  await page.getByRole('button', { name: '撤销删除' }).click();
  await expect(moved).toBeVisible();
  await page.locator('#nav-desktop-notice').click();
  const convert = page.getByRole('button', { name: '转为待办', exact: true });
  await convert.click();
  await expect(page.getByText('已加入待办「【待办】阶段二通知」')).toBeVisible();
  await convert.click();
  await expect(page.getByText('已有待办「【待办】阶段二通知」')).toBeVisible();
});

test('T7 25 分钟计时提交失败不报成功，重试后刷新并下载 PDF 和 Markdown', async ({ page }) => {
  test.setTimeout(60_000);
  await seedCore(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
      if (args[0].key === 'focusHistory') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('模拟配额失败', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  const taskRow = page.locator('div[draggable]').filter({ has: page.getByText(task.title, { exact: true }) }).first();
  await taskRow.getByTitle('开启此待办专属番茄钟深度专注').click();
  await expect(page.getByText('25:00', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '开始专注', exact: true }).click();
  await expect(page.getByText('24:59', { exact: true })).toBeVisible();
  // 模拟标签页休眠后的时间跳变，让已经运行的计时器处理超时。
  await page.clock.fastForward(25 * 60_000);
  const retry = page.getByRole('button', { name: '重试保存', exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByText('专注 25 分钟已保存到本机')).toHaveCount(0);
  await retry.click();
  await expect(page.getByText('专注 25 分钟已保存到本机')).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#nav-desktop-profile').click();
  const md = await downloaded(page, () => page.getByRole('button', { name: '导出 Markdown' }).click());
  const pdf = await downloaded(page, () => page.getByRole('button', { name: '导出 PDF 报告' }).click());
  expect(md.buffer.toString()).toContain('累计专注：25 分钟 · 1 次');
  expect(md.buffer.toString()).toContain(`| ${task.id} | 25 |`);
  expect(pdf.buffer.toString('latin1')).toContain('/Subject (Focus: 25 min / 1 sessions)');
});

test('T8 双出口同一备份格式，空环境恢复后可打开改期课、分类待办与专注历史', async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  await seedCore(page);
  await page.evaluate(async ({ task, course }) => {
    const path = '/src/services/api.ts';
    const { CampusAPI } = await import(path) as typeof import('../../src/services/api');
    const repoPath = '/src/storage/repository.ts';
    const { repository } = await import(repoPath) as typeof import('../../src/storage/repository');
    const schedulePath = '/src/lib/courseOccurrences.ts';
    const { moveCourseOccurrence } = await import(schedulePath) as typeof import('../../src/lib/courseOccurrences');
    await CampusAPI.saveTask(repository.get('tasks')!.find(value => value.id === task.id)!, undefined, 25);
    await moveCourseOccurrence(course.id, '2026-12-07', '2026-12-08', '2026-12-07');
  }, { task, course });

  await page.locator('#nav-desktop-profile').click();
  await page.getByRole('button', { name: '备份 JSON' }).click();
  const file = await downloaded(page, () => page.getByRole('button', { name: '下载 JSON' }).click());
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click();
  await page.keyboard.press('Control+p');
  await page.getByText('备份与导出数据 (JSON)', { exact: true }).click();
  const shortcutFile = await downloaded(page, () => page.getByRole('button', { name: '下载 JSON' }).click());
  const { exportedAt: firstExportTime, ...profileBackup } = JSON.parse(file.buffer.toString());
  const { exportedAt: secondExportTime, ...shortcutBackup } = JSON.parse(shortcutFile.buffer.toString());
  expect(Date.parse(secondExportTime)).toBeGreaterThanOrEqual(Date.parse(firstExportTime));
  expect(shortcutBackup).toEqual(profileBackup);

  const targetBrowser = process.env.PLAYWRIGHT_RESTORE_CHANNEL ? await chromium.launch({ channel: process.env.PLAYWRIGHT_RESTORE_CHANNEL }) : browser;
  const fresh = await targetBrowser.newContext({ baseURL });
  try {
    await fresh.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
    const other = await fresh.newPage();
    await other.clock.setFixedTime(new Date('2026-12-07T03:00:00Z'));
    await other.goto('/', { waitUntil: 'domcontentloaded' });
    await other.locator('#nav-desktop-profile').click();
    await other.getByRole('button', { name: '导入备份', exact: true }).click();
    await other.getByLabel('选择 CampusOS JSON 文件').setInputFiles({ ...file, mimeType: 'application/json' });
    await expect(other.getByText('2.0.0 替换预览（本机 → 文件）')).toBeVisible();
    await other.getByRole('button', { name: '确认替换' }).click();
    await expect(other.getByText('恢复完成，已保存到本机')).toBeVisible();
    await expect(other.getByRole('button', { name: '下载替换前快照' })).toBeVisible();
    await other.getByRole('dialog').getByRole('button', { name: '关闭' }).click();
    await other.locator('#nav-desktop-schedule').click();
    await other.locator('[data-week-day="2"]').getByRole('button', { name: new RegExp(course.course_name) }).click();
    await expect(other.getByRole('button', { name: '删除课程' })).toBeVisible();
    await other.keyboard.press('Escape');
    await other.reload({ waitUntil: 'domcontentloaded' });
    await other.locator('div[draggable]').filter({ has: other.getByText(task.title, { exact: true }) }).first().getByText(task.title, { exact: true }).click();
    await expect(other.getByText('阶段二分类', { exact: true }).first()).toBeVisible();
    await expect(other.getByText('25m', { exact: true }).first()).toBeVisible();
    await other.getByRole('button', { name: '取消', exact: true }).click();
    await other.locator('div[draggable]').filter({ has: other.getByText(task.title, { exact: true }) }).first()
      .getByTitle('开启此待办专属番茄钟深度专注').click();
    await other.getByRole('button', { name: '学程档案与趋势' }).click();
    await other.getByText('展开小结', { exact: true }).click();
    await expect(other.getByText('在待办详情中完成 25 分钟专注投入。', { exact: true })).toBeVisible();
    const restored = await other.evaluate(async () => {
      const path = '/src/services/backupService.ts';
      const { backupService } = await import(path) as typeof import('../../src/services/backupService');
      return backupService.create();
    });
    const source = JSON.parse(file.buffer.toString());
    expect(restored.counts).toEqual(source.counts);
    expect(restored.data).toEqual(source.data);
  } finally {
    await fresh.close();
    if (targetBrowser !== browser) await targetBrowser.close();
  }
});
