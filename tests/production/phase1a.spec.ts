import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { INITIAL_COURSES, INITIAL_NOTICES, INITIAL_SETTINGS, INITIAL_TASKS, INITIAL_USER } from '../../src/mockData';

const host = '127.0.0.1';

async function availablePort() {
  const server = createServer().listen(0, host);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('未能分配测试端口');
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

async function startProduction(port?: number) {
  // npm 将输入管道交给子命令，关闭父侧管道时只退出本次测试启动的服务器。
  const shutdown = encodeURIComponent(`if (process.argv.length === 1) {
    process.stdin.once('end', () => process.exit(0));
    process.stdin.resume();
  }`);
  const environment = {
    ...process.env, GEMINI_API_KEY: '', NODE_ENV: 'development',
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=data:text/javascript,${shutdown}`,
  };
  delete (environment as NodeJS.ProcessEnv).PORT;
  const env = port ? { ...environment, PORT: String(port) } : environment;
  const origin = `http://${host}:${port ?? 3000}`;
  const windows = process.platform === 'win32';
  const command = windows ? 'cmd.exe' : 'npm';
  const args = windows ? ['/d', '/s', '/c', 'npm start'] : ['start'];
  const child = spawn(command, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', value => { output += value; });
  child.stderr.on('data', value => { output += value; });
  const stop = async () => {
    if (!child.pid || child.exitCode !== null) return;
    const exited = once(child, 'exit');
    child.stdin.end();
    await exited;
    await expect.poll(async () => {
      try { return (await fetch(`${origin}/api/health`)).ok; } catch { return false; }
    }).toBe(false);
  };
  try {
    await expect.poll(() => output, { timeout: 10_000 }).toContain(`[CampusOS] production ${origin}`);
  } catch (error) {
    await stop();
    throw error;
  }
  return { origin, stop };
}

async function openLegacyOrigin(page: Page, origin: string) {
  const fixture = `${origin}/legacy-fixture`;
  await page.route(fixture, route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }));
  await page.goto(fixture);
}

async function migrateFromUi(page: Page, origin: string) {
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载快照并迁移' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^campusos-legacy-storage-.*\.json$/);
  expect(await file.failure()).toBeNull();
  await expect(page.getByText('本机存储就绪', { exact: true })).toBeVisible();
}

async function testCoreRecord(page: Page, key: 'courses' | 'notices' | 'tasks', clear = false) {
  return page.evaluate(async ({ key, clear }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('campusos', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction('core', clear ? 'readwrite' : 'readonly');
        const store = tx.objectStore('core');
        const request = store.get(key);
        request.onsuccess = () => {
          if (clear) store.put({ key, value: [], revision: (request.result?.revision ?? 0) + 1 });
        };
        tx.oncomplete = () => resolve(request.result?.value);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, { key, clear });
}

test('T10：npm start 使用生产模式，监听回环并隔离产物与跨站请求', async ({ request }) => {
  const clientFiles = await readdir('dist/client', { recursive: true });
  expect(clientFiles).toContain('index.html');
  expect(clientFiles.filter(file => /\.(?:cjs|map)$/i.test(file))).toEqual([]);
  expect((await stat('dist/server/server.cjs')).isFile()).toBe(true);
  expect(await readdir('dist/server')).toEqual(['server.cjs']);

  const port = await availablePort();
  const server = await startProduction(port);
  try {
    if (process.platform === 'win32') {
      const listeners = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true })
        .split(/\r?\n/).filter(line => new RegExp(`^\\s*TCP\\s+\\S+:${port}\\s+\\S+\\s+LISTENING\\b`).test(line));
      expect(listeners).toHaveLength(1);
      expect(listeners[0]).toContain(`${host}:${port} `);
    }
    expect(await (await request.get(`${server.origin}/api/health`)).json()).toMatchObject({ status: 'ok', mode: 'production' });
    expect((await request.get(server.origin)).ok()).toBe(true);
    for (const filename of ['/server.cjs', '/server.cjs.map', '/server/server.cjs', '/@vite/client', '/api/user/profile', '/api/task/list']) {
      const response = await request.get(server.origin + filename);
      expect(response.status(), filename).toBe(filename === '/@vite/client' ? 200 : 404);
      if (filename === '/@vite/client') expect(response.headers()['content-type']).toContain('text/html');
    }
    const allowed = await request.get(`${server.origin}/api/health`, { headers: { Origin: server.origin } });
    expect(allowed.headers()['access-control-allow-origin']).toBe(server.origin);
    const unrelated = await request.get(`${server.origin}/api/health`, { headers: { Origin: 'http://localhost:9999' } });
    expect(unrelated.status()).toBe(403);
    expect(unrelated.headers()['access-control-allow-origin']).toBeUndefined();
    const unrelatedHost = await request.get(`${server.origin}/api/health`, { headers: { Host: 'unrelated.example' } });
    expect(unrelatedHost.status()).toBe(403);
    const allowedOptions = await request.fetch(`${server.origin}/api/ai/chat`, {
      method: 'OPTIONS', headers: { Origin: `http://localhost:${port}`, 'Access-Control-Request-Method': 'POST' },
    });
    expect(allowedOptions.status()).toBe(204);
    const ai = `${server.origin}/api/ai/chat`;
    expect((await request.post(ai, { data: {} })).status()).toBe(400);
    expect((await request.post(ai, { data: { message: 'x'.repeat(140_000) } })).status()).toBe(413);
    for (let index = 0; index < 28; index++) {
      expect((await request.post(ai, { data: { message: '请整理高数复习重点' } })).status()).toBe(200);
    }
    expect((await request.post(ai, { data: { message: '请整理高数复习重点' } })).status()).toBe(429);
  } finally {
    await server.stop();
  }
});

test('T3 与功能入口：非东八区浏览器显示上海学期周，暂缓入口不可见', async ({ page }) => {
  const port = await availablePort();
  const server = await startProduction(port);
  try {
    await page.clock.setFixedTime(new Date('2026-12-05T16:05:00Z'));
    await openLegacyOrigin(page, server.origin);
    await page.evaluate(({ settings, task }) => {
      localStorage.setItem('campus_os_settings_v1', JSON.stringify(settings));
      localStorage.setItem('campus_os_tasks_v1', JSON.stringify([task]));
    }, { settings: INITIAL_SETTINGS, task: { ...INITIAL_TASKS[0], deadline: '2026-08-31', priority: 'high' } });
    await migrateFromUi(page, server.origin);
    const header = page.locator('header');
    await expect(header).toContainText('第 14 周');
    await expect(header).toContainText('星期日');
    await expect(page.getByText(/今日暂无高优先期待处理事项/)).toBeVisible();
    await expect(page.getByText('群消息待办', { exact: true })).toHaveCount(0);
    await expect(page.getByText('充值与门禁', { exact: true })).toHaveCount(0);

    await page.locator('#header-command-palette-btn').click();
    await page.getByPlaceholder(/^输入指令/).fill('群消息');
    await expect(page.getByText('AI 群消息待办提取中心', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.locator('#nav-desktop-ai').click();
    await expect(page.getByText(/Focus Music 专注白噪音与 Lo-Fi/)).toHaveCount(0);
    await page.locator('#header-focus-mode-toggle').click();
    await expect(page.getByText(/专注原声音景面板/)).toBeVisible();
    await expect(page.getByRole('button', { name: '开启音景' })).toBeVisible();
    await expect(page.getByText(/Focus Music 专注白噪音与 Lo-Fi|全校自习专注榜|情绪画板/)).toHaveCount(0);

    await page.clock.setFixedTime(new Date('2026-12-06T16:00:00Z'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(header).toContainText('第 15 周');
    await expect(header).toContainText('星期一');
    await page.clock.setFixedTime(new Date('2026-08-29T16:00:00Z'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(header).toContainText('未开学');
  } finally {
    await server.stop();
  }
});

test('T1：旧资料、待办状态与顺序、通知收藏及双向已读状态跨刷新和 Express 重启保留', async ({ context }) => {
  // 此用例包含迁移、服务重启、备份下载和多次重开，单独预留执行时间。
  test.setTimeout(60_000);
  const port = await availablePort();
  let server = await startProduction(port);
  const course = INITIAL_COURSES[0];
  const noticeA = { ...INITIAL_NOTICES[0], is_read: false, is_starred: false };
  const noticeB = { ...INITIAL_NOTICES[1], is_read: true, is_starred: false };
  const tasks = ['待办甲', '待办乙', '待办丙'].map((title, i) => ({
    ...INITIAL_TASKS[0], id: `legacy-task-${i}`, title, priority: 'high', is_completed: false,
    deadline: '2026-08-31', is_recurring: false,
  }));
  const data = {
    user: { ...INITIAL_USER, username: '旧资料' }, courses: [course], notices: [noticeA, noticeB], tasks,
    settings: { ...INITIAL_SETTINGS, notification_alert: false }, custom_categories: [],
  };
  let page = await context.newPage();
  const taskList = (tab: Page) => tab.locator('div.glass-panel').filter({
    has: tab.getByRole('heading', { name: '待办任务清单', exact: true }),
  });
  const taskRow = (tab: Page, title: string) => taskList(tab).locator('div[draggable]').filter({
    has: tab.getByText(title, { exact: true }),
  });
  async function assertState(tab: Page) {
    await expect(tab.getByText('本机存储就绪')).toBeVisible();
    await expect(taskRow(tab, '待办乙')).toBeVisible();
    await expect(taskList(tab).locator('div[draggable]').first()).toContainText('待办丙');
    await taskList(tab).getByRole('button', { name: '已完成', exact: true }).click();
    await expect(taskRow(tab, '待办甲').getByTitle('标记为未完成')).toBeVisible();
    await tab.locator('#nav-desktop-notice').click();
    await expect(tab.locator(`#notice-star-${noticeA.id}`)).toHaveAttribute('title', '取消收藏');
    await expect(tab.locator(`#notice-read-${noticeA.id}`)).toHaveAttribute('title', '标为未读');
    await expect(tab.locator(`#notice-read-${noticeB.id}`)).toHaveAttribute('title', '标为已读');
    await tab.locator('#nav-desktop-profile').click();
    await expect(tab.getByRole('heading', { name: '新资料' })).toBeVisible();
  }
  try {
    const calls: string[] = [];
    context.on('request', req => {
      if (new URL(req.url()).pathname.startsWith('/api/')) calls.push(req.url());
    });
    await openLegacyOrigin(page, server.origin);
    await page.evaluate(entries => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(`campus_os_${key}_v1`, JSON.stringify(value));
    }, data);
    await migrateFromUi(page, server.origin);
    await expect(page.getByText('群消息待办', { exact: true })).toHaveCount(0);
    await taskRow(page, '待办甲').getByTitle('标记为已完成').click();
    await taskRow(page, '待办丙').getByTitle('上移排序').click();
    await page.locator('#nav-desktop-notice').click();
    await page.locator(`#notice-star-${noticeA.id}`).click();
    await page.locator(`#notice-read-${noticeA.id}`).click();
    await page.locator(`#notice-read-${noticeB.id}`).click();
    await page.locator('#nav-desktop-profile').click();
    await page.getByRole('button', { name: '编辑资料' }).click();
    await page.getByLabel('姓名', { exact: true }).fill('新资料');
    await page.getByRole('button', { name: '保存变更' }).click();
    await expect(page.getByRole('heading', { name: '新资料' })).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertState(page);
    await page.close();
    page = await context.newPage();
    await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
    await assertState(page);
    await server.stop();
    server = await startProduction(port);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertState(page);
    expect(calls).toEqual([]);

    await expect(page.getByRole('button', { name: /充值/ })).toHaveCount(0);
    await page.locator('#profile-backup-data-btn').click();
    const backup = page.getByRole('dialog', { name: '导出完整备份' });
    await expect(backup).toBeVisible();
    const download = page.waitForEvent('download');
    await backup.getByRole('button', { name: '下载 JSON', exact: true }).click();
    const exported = await download;
    expect(exported.suggestedFilename()).toMatch(/^CampusOS_Backup_.*\.json$/);
    expect(await exported.failure()).toBeNull();
    await backup.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByText('本机存储就绪', { exact: true }).click();
    await expect(page.getByText(/最近发起备份 · \d{4}-\d{2}-\d{2}/)).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByRole('status').getByText('离线', { exact: true })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByRole('status').getByText('离线', { exact: true })).toHaveCount(0);

    await page.keyboard.press('Control+k');
    await page.getByPlaceholder(/^搜索课程/).fill(course.course_name);
    await page.getByText(course.course_name, { exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: '删除课程' }).click();
    await expect.poll(() => testCoreRecord(page, 'courses')).toEqual([]);

    await testCoreRecord(page, 'tasks', true);
    await testCoreRecord(page, 'notices', true);
    await page.close();
    page = await context.newPage();
    await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
    await expect(taskList(page).getByText(/无待处理事项/)).toBeVisible();
    await page.locator('#nav-desktop-notice').click();
    await expect(page.locator('[id^=notice-read-]')).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder(/^搜索课程/).fill(course.course_name);
    await expect(page.getByText(course.course_name, { exact: true })).toHaveCount(0);
    expect(await Promise.all([
      testCoreRecord(page, 'courses'), testCoreRecord(page, 'tasks'), testCoreRecord(page, 'notices'),
    ])).toEqual([[], [], []]);
    expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(`campus_os_${key}_v1`)),
      ['courses', 'tasks', 'notices'])).toEqual([JSON.stringify(data.courses), JSON.stringify(data.tasks), JSON.stringify(data.notices)]);
  } finally {
    await server.stop();
  }
});


test('T7 空态：历史、连胜和每个热力图日期均为零', async ({ page }) => {
  const server = await startProduction(await availablePort());
  try {
    await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/无待处理事项/).first()).toBeVisible();
    await page.locator('#nav-desktop-profile').click();
    await expect(page.getByText('🔥 连胜 0 天')).toBeVisible();
    const heatmapDays = page.locator('[title*=" · 专注 "][title*=" 分钟"]');
    expect(await heatmapDays.count()).toBeGreaterThan(20);
    await expect(page.locator('[title*=" · 专注 "][title*=" 分钟"]:not([title*=" · 专注 0 分钟"])')).toHaveCount(0);
    await page.locator('#header-focus-mode-toggle').click();
    await expect(page.getByText('暂无符合筛选条件的学程记录')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('campus_os_pomodoro_history_records_v1'))).toBeNull();
  } finally {
    await server.stop();
  }
});

test('T9：生产应用离线重开、编辑持久化与手动更新', async ({ page, context, request }) => {
  const server = await startProduction(await availablePort());
  const workerPath = 'dist/client/sw.js';
  let worker: string | undefined;
  try {
    const blockedFontRequests: string[] = [];
    context.on('request', req => {
      if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(req.url())) blockedFontRequests.push(req.url());
    });
    await openLegacyOrigin(page, server.origin);
    await page.evaluate(({ course, settings }) => {
      localStorage.setItem('campus_os_courses_v1', JSON.stringify([course]));
      localStorage.setItem('campus_os_settings_v1', JSON.stringify(settings));
    }, { course: { ...INITIAL_COURSES[0], course_name: '离线验证课程' }, settings: INITIAL_SETTINGS });
    await migrateFromUi(page, server.origin);
    const html = await (await request.get(server.origin)).text();
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    const manifest = await (await request.get(server.origin + '/manifest.json')).json();
    for (const size of [192, 512]) {
      const entry = manifest.icons.find(icon => icon.sizes === size + 'x' + size && icon.type === 'image/png');
      expect(entry).toBeTruthy();
      const png = await (await request.get(server.origin + entry.src)).body();
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.getByTitle('添加到桌面 & PWA 沉浸运行', { exact: true }).click();
    const pwa = page.getByRole('dialog', { name: '安装与离线使用' });
    await expect(pwa.getByRole('status')).toContainText('应用文件已就绪');
    await pwa.getByRole('button', { name: '关闭安装说明' }).click();
    const originalCaches = await page.evaluate(() => caches.keys());
    expect(originalCaches.filter(name => name.startsWith('campusos-shell-'))).toHaveLength(1);

    await context.setOffline(true);
    await page.close();
    const offline = await context.newPage();
    await offline.clock.setFixedTime(new Date('2026-12-07T06:00:00Z'));
    await offline.goto(server.origin, { waitUntil: 'domcontentloaded' });
    await expect(offline.getByText('本机存储就绪', { exact: true })).toBeVisible();
    await expect(offline.getByText('离线验证课程', { exact: true }).first()).toBeVisible();
    await offline.locator('#nav-desktop-schedule').click();
    await expect(offline.getByText('周课表', { exact: true }).first()).toBeVisible();
    await expect(offline.getByText('离线验证课程', { exact: true }).first()).toBeVisible();
    await offline.locator('#nav-desktop-home').click();
    const taskList = offline.locator('div.glass-panel').filter({
      has: offline.getByRole('heading', { name: '待办任务清单', exact: true }),
    });
    await taskList.getByRole('button', { name: /^新建学习\/作业待办/ }).click();
    await offline.getByPlaceholder(/^例如：周五计算机网络/).fill('断网创建的待办');
    await offline.getByRole('button', { name: '保存待办', exact: true }).click();
    const task = taskList.locator('div[draggable]').filter({ hasText: '断网创建的待办' });
    await expect(task).toBeVisible();
    await task.getByTitle('编辑待办及具体时间', { exact: true }).click();
    const taskTitle = offline.getByPlaceholder(/^例如：周五计算机网络/);
    await taskTitle.fill('断网修改的待办');
    await offline.getByRole('button', { name: '保存待办', exact: true }).click();
    // 新建和编辑共用同一条提示。表单在本次保存完成后关闭，等关闭后再刷新。
    await expect(taskTitle).toHaveCount(0);
    await expect(offline.getByText('待办已保存到本机', { exact: true })).toBeVisible();
    await offline.reload({ waitUntil: 'domcontentloaded' });
    await expect(taskList.getByText('断网修改的待办', { exact: true })).toBeVisible();
    expect(await offline.evaluate(async () => {
      try { await fetch('/api/health'); return true; } catch { return false; }
    })).toBe(false);

    worker = await readFile(workerPath, 'utf8');
    const updatedWorker = worker.replace(/campusos-shell-[a-f0-9]+/, 'campusos-shell-c0ffee');
    expect(updatedWorker).not.toBe(worker);
    await writeFile(workerPath, updatedWorker);
    await context.setOffline(false);
    await offline.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await expect(offline.getByText('新版已就绪', { exact: true })).toBeVisible();
    await expect(taskList.getByText('断网修改的待办', { exact: true })).toBeVisible();
    const navigated = offline.waitForEvent('framenavigated');
    await offline.getByRole('button', { name: '刷新应用', exact: true }).click();
    await navigated;
    await expect(taskList.getByText('断网修改的待办', { exact: true })).toBeVisible();

    const cached = await offline.evaluate(async () => {
      const cacheNames = await caches.keys();
      const urls = (await Promise.all(cacheNames.map(async name => (await (await caches.open(name)).keys()).map(r => r.url)))).flat();
      return { cacheNames, urls };
    });
    expect(cached.cacheNames.filter(name => name.startsWith('campusos-shell-'))).toEqual(['campusos-shell-c0ffee']);
    expect(cached.urls.every(url => url.startsWith(server.origin) && !url.includes('/api/'))).toBe(true);
    expect(blockedFontRequests).toEqual([]);
  } finally {
    if (worker !== undefined) await writeFile(workerPath, worker);
    await server.stop();
  }
});

test('T11：文本附件四状态、当前档案、离线回执与计划写入确认', async ({ page, context }) => {
  const server = await startProduction(await availablePort());
  try {
    await openLegacyOrigin(page, server.origin);
    await page.evaluate(({ user, course }) => {
      localStorage.setItem('campus_os_user_v1', JSON.stringify(user));
      localStorage.setItem('campus_os_courses_v1', JSON.stringify([course]));
    }, {
      user: { ...INITIAL_USER, major: '园艺学' },
      course: { ...INITIAL_COURSES[0], course_name: '植物生理学' },
    });
    await migrateFromUi(page, server.origin);
    await page.locator('#nav-desktop-ai').click();
    const choose = page.getByLabel('选择 TXT / Markdown 附件');
    await expect(choose).toHaveAttribute('accept', '.txt,.md,.markdown');
    await choose.setInputFiles({ name: '空白.md', mimeType: 'text/markdown', buffer: Buffer.alloc(0) });
    await expect(page.getByText('已选择', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '提取文本' }).click();
    await expect(page.getByRole('alert')).toContainText('空文件');
    await page.getByRole('button', { name: '取消附件' }).click();
    await expect(page.getByText('已选择', { exact: true })).toHaveCount(0);

    const text = '# 田间实验\n观察叶片';
    await choose.setInputFiles({ name: '讲义.md', mimeType: 'text/markdown', buffer: Buffer.from(text) });
    await page.getByRole('button', { name: '提取文本' }).click();
    await expect(page.getByText('已提取文本', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '纳入本次上下文' }).click();
    await expect(page.getByText('已纳入上下文', { exact: true })).toBeVisible();
    await page.getByText('发送范围预览', { exact: false }).click();
    await expect(page.locator('pre').filter({ hasText: '观察叶片' })).toBeVisible();

    const response = page.waitForResponse(res => res.url().endsWith('/api/ai/chat'));
    const send = async (message: string) => {
      await page.locator('#ai-chat-input').fill(message);
      await page.locator('#ai-chat-send').click();
    };
    await send('整理讲义');
    const chat = await response;
    expect(chat.request().postDataJSON()).toMatchObject({
      operation: 'chat', attachment: text, context: { major: '园艺学', courses: ['植物生理学'] },
    });
    expect(await chat.json()).toMatchObject({
      source: 'server_rule', fallback_reason: 'missing_api_key', attachment_received: true,
    });
    await expect(page.getByText('已发送服务端', { exact: true })).toBeVisible();
    await expect(page.getByText('服务端规则 · 服务端未配置模型密钥')).toBeVisible();

    await page.getByRole('button', { name: '关闭附件记录' }).click();
    await choose.setInputFiles({ name: '离线.txt', mimeType: 'text/plain', buffer: Buffer.from('离线附件') });
    await page.getByRole('button', { name: '提取文本' }).click();
    await page.getByRole('button', { name: '纳入本次上下文' }).click();
    await context.setOffline(true);
    await send('验证离线');
    await expect(page.getByText('本次未收到服务端的附件回执。', { exact: false })).toBeVisible();
    await expect(page.getByText('已纳入上下文', { exact: true })).toBeVisible();
    await expect(page.getByText('已发送服务端', { exact: true })).toHaveCount(0);
    await context.setOffline(false);

    await page.locator('#nav-desktop-home').click();
    await page.getByRole('button', { name: '智能自习规划 (Smart Study Plan)', exact: true }).click();
    await expect(page.getByText('本机规则 · 服务端未配置模型密钥', { exact: false })).toBeVisible();
    const firstPreview = page.getByRole('button', { name: '预览待办', exact: true }).first();
    await firstPreview.click();
    const preview = page.getByRole('dialog', { name: '预览计划待办' });
    const plannedTitle = (await preview.locator('li strong').textContent())!;
    expect(await testCoreRecord(page, 'tasks')).toBeUndefined();
    await preview.getByRole('button', { name: '取消' }).click();
    await firstPreview.click();
    await preview.getByRole('button', { name: '确认加入待办' }).click();
    await expect(preview).toHaveCount(0);
    expect(await testCoreRecord(page, 'tasks')).toMatchObject([{ title: plannedTitle }]);

    await page.getByRole('button', { name: '完成预览', exact: true }).click();
    await page.getByRole('button', { name: /^新建学习\/作业待办/ }).click();
    await page.getByPlaceholder(/^例如：周五计算机网络/).fill('整理田间实验数据');
    await page.getByRole('button', { name: 'AI 智能拆解', exact: true }).click();
    await expect(page.getByText('本机规则 · 服务端未配置模型密钥', { exact: true })).toBeVisible();
    expect(await testCoreRecord(page, 'tasks')).toMatchObject([{ title: plannedTitle }]);
  } finally {
    await context.setOffline(false);
    await server.stop();
  }
});

test('阶段 4：键盘能进入搜索、循环焦点并返回原入口', async ({ page }) => {
  const server = await startProduction(await availablePort());
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(server.origin);
    await expect(page.locator('#main-content')).toBeVisible();
    const skip = page.getByRole('link', { name: '跳到主内容' });
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    const courseTab = page.locator('#nav-desktop-schedule');
    await courseTab.focus();
    await page.keyboard.press('Control+k');
    const search = page.getByRole('dialog', { name: '全局搜索' });
    const query = search.getByPlaceholder(/^搜索课程/);
    await expect(query).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(search.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(query).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);
    await expect(courseTab).toBeFocused();
    expect(await page.locator('.animate-orb-1')
      .evaluate(orb => Number.parseFloat(getComputedStyle(orb).animationDuration))).toBeLessThan(0.001);
  } finally {
    await server.stop();
  }
});

test('阶段 4：窄屏编辑截止时间，保存后回到原课表月历', async ({ page }) => {
  const server = await startProduction(await availablePort());
  try {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.clock.setFixedTime(new Date('2026-12-07T02:00:00Z'));
    await page.goto(server.origin);
    await page.getByRole('button', { name: /^新建学习\/作业待办/ }).click();
    await page.getByLabel('待办标题').fill('移动端截止时间回归');
    await page.getByRole('button', { name: '保存待办', exact: true }).click();

    await page.locator('#nav-mobile-schedule').click();
    await page.getByRole('button', { name: '月历与日程' }).click();
    const day = page.getByRole('button', { name: '2026-12-07', exact: true });
    await day.click();
    const task = page.getByRole('button', { name: '移动端截止时间回归', exact: true }).last();
    await task.click();
    const dialog = page.getByRole('dialog', { name: '待办编辑器' });
    await dialog.getByLabel('截止日期', { exact: true }).fill('2026-12-07');
    await dialog.getByLabel('指定具体截止时点').check();
    await dialog.getByLabel('截止时间', { exact: true }).fill('18:45');
    const save = dialog.getByRole('button', { name: '保存待办', exact: true });
    await expect(save).toBeInViewport();
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    await expect(task).toBeFocused();
    expect(await testCoreRecord(page, 'tasks')).toMatchObject([{ title: '移动端截止时间回归', deadline: '2026-12-07 18:45' }]);
  } finally {
    await server.stop();
  }
});

test('阶段 4：异步页面加载失败后可从错误界面返回首页', async ({ browser }) => {
  const server = await startProduction(await availablePort());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await context.route('**/assets/ScheduleTab-*.js', route => route.abort());
    const page = await context.newPage();
    await page.goto(server.origin);
    await page.locator('#nav-desktop-schedule').click();
    await expect(page.getByRole('alert')).toContainText('请重新打开首页');
    await expect(page.getByRole('button', { name: '重新加载应用' })).toBeVisible();
    await page.getByRole('button', { name: '返回首页' }).click();
    await expect(page.locator('#nav-desktop-home')).toHaveAttribute('aria-current', 'page');
  } finally {
    await context.close();
    await server.stop();
  }
});
