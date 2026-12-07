import { chromium, type Browser, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { afterAll, beforeAll, expect, test } from 'vitest';

type BrowserModule = typeof import('../../src/storage/legacyMigration') &
  typeof import('../../src/storage/database') & typeof import('../../src/storage/repository') &
  typeof import('../../src/services/pomodoroHistory') & typeof import('../../src/lib/focusMilestones');

declare global {
  interface Window { migrationTest: BrowserModule }
}

let browser: Browser;
let bundle: string;

beforeAll(async () => {
  const result = await build({
    stdin: { contents: `
      export * from './src/storage/legacyMigration';
      export * from './src/storage/database';
      export * from './src/storage/repository';
      export * from './src/services/pomodoroHistory';
      export * from './src/lib/focusMilestones';
    `, resolveDir: process.cwd() },
    format: 'iife', globalName: 'migrationTest', bundle: true, write: false,
  });
  bundle = result.outputFiles[0].text;
  const windowsChrome = process.platform === 'win32' &&
    [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .some(directory => directory && existsSync(`${directory}/Google/Chrome/Application/chrome.exe`));
  const channel = process.env.PLAYWRIGHT_CHROMIUM_CHANNEL ??
    (!existsSync(chromium.executablePath()) && windowsChrome ? 'chrome' : undefined);
  browser = await chromium.launch({ channel });
});

afterAll(async () => { await browser?.close(); });

async function isolatedPage(run: (page: Page) => Promise<void>) {
  const page = await browser.newPage();
  try {
    await page.route('http://campusos.test/', route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }));
    await page.goto('http://campusos.test/');
    await page.addScriptTag({ content: bundle });
    await run(page);
  } finally {
    await page.close();
  }
}

test('两个标签同时迁移时只提交一次，之后再迁移仍保留正式编辑', async () => {
  await isolatedPage(async page => {
    const result = await page.evaluate(async () => {
      const { captureLegacyStorage, migrateLegacyStorage, openCampusDatabase, readDatabase, CampusRepository } = window.migrationTest;
      localStorage.setItem('campus_os_custom_categories_v1', '[{"id":"custom","name":"课设"}]');
      localStorage.setItem('campus_os_courses_v1', '[{"id":"course","course_name":"高数"}]');
      localStorage.setItem('campus_os_month_calendar_event_overrides_v1', '{"course_course":{"id":"course","type":"course","title":"高数","originalDate":"2026-10-01","newDate":"2026-10-02","movedAt":"2026-10-01T00:00:00Z"}}');
      localStorage.setItem('campus_os_pomodoro_history_records_v1', '[{"id":"focus","date":"2026-10-01","time":"12:10","durationMinutes":25,"subject":"高数"}]');
      localStorage.setItem('campus_os_chat_v1', '[{"id":"private","content":"私密原文"}]');
      const snapshot = captureLegacyStorage(localStorage, location.origin);
      const [first, second] = await Promise.all([openCampusDatabase(), openCampusDatabase()]);
      const outcomes = await Promise.all([migrateLegacyStorage(first, snapshot), migrateLegacyStorage(second, snapshot)]);
      const before = await readDatabase(first);
      const repository = new CampusRepository();
      await repository.initialize();
      await repository.set('dailyFocusGoal', 90);
      await migrateLegacyStorage(second, snapshot);
      const after = await readDatabase(second);
      first.close();
      second.close();
      return { outcomes, before, after, raw: localStorage.getItem('campus_os_chat_v1') };
    });
    expect(result.outcomes.sort()).toEqual(['already-migrated', 'migrated']);
    expect(result.before).toMatchObject({
      customCategories: { value: [{ id: 'custom', name: '课设' }] },
      calendarOverrides: { value: { course_course: { newDate: '2026-10-02' } } },
      focusHistory: { value: [{ id: 'focus', durationMinutes: 25 }] },
    });
    expect(JSON.stringify(result.after)).not.toContain('私密原文');
    const { dailyFocusGoal, ...unchanged } = result.after;
    expect(dailyFocusGoal?.value).toBe(90);
    expect(unchanged).toEqual(result.before);
    expect(result.raw).toContain('私密原文');
  });
});

test.each(['invalid-json', 'abort', 'quota', 'readback'] as const)('迁移遇到 %s 时全部回滚，21 键可逐字恢复', async failure => {
  await isolatedPage(async page => {
    const result = await page.evaluate(async failureMode => {
      const { captureLegacyStorage, migrateLegacyStorage, openCampusDatabase, readDatabase } = window.migrationTest;
      const keys = Object.keys(captureLegacyStorage(localStorage, location.origin).entries);
      for (const key of keys) localStorage.setItem(key, '[]');
      const objects = ['user', 'settings', 'month_calendar_event_overrides', 'todo_extraction_stats'];
      for (const key of objects) localStorage.setItem(`campus_os_${key}_v1`, '{}');
      localStorage.setItem('campus_os_courses_v1', '[{"id":"course","course_name":"高数"}]');
      localStorage.setItem('campus_os_daily_focus_goal_v1', '120');
      localStorage.setItem('campus_os_focus_reminder_enabled', 'true');
      localStorage.setItem('campus_os_focus_ambient_bg_v1', 'default');
      localStorage.setItem('campus_os_equipped_milestone_badge_v1', 'early_bird');
      localStorage.setItem('campus_os_pomodoro_stats_v2', '{"date":"2026-10-01","totalFocusMinutes":40}');
      const tasksKey = 'campus_os_tasks_v1';
      if (failureMode === 'invalid-json') localStorage.setItem(tasksKey, '{"truncated":');

      const snapshot = captureLegacyStorage(localStorage, location.origin);
      const db = await openCampusDatabase();
      const put = IDBObjectStore.prototype.put;
      let writes = 0;
      if (failureMode !== 'invalid-json') {
        IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
          if (++writes === 2) {
            if (failureMode === 'quota') throw new DOMException('测试配额耗尽', 'QuotaExceededError');
            if (failureMode === 'readback') return put.call(this, { ...args[0], value: [] });
            const request = put.apply(this, args);
            this.transaction.abort();
            return request;
          }
          return put.apply(this, args);
        };
      }

      let errorName = '';
      let errorMessage = '';
      try {
        await migrateLegacyStorage(db, snapshot);
      } catch (error) {
        errorName = (error as Error).name;
        errorMessage = (error as Error).message;
      } finally {
        IDBObjectStore.prototype.put = put;
      }
      const unchanged = keys.length === 21 && keys.every(key => localStorage.getItem(key) === snapshot.entries[key].raw);
      const beforeRetry = await readDatabase(db);
      if (failureMode === 'invalid-json') localStorage.setItem(tasksKey, '[]');
      const retry = await migrateLegacyStorage(db, captureLegacyStorage(localStorage, location.origin));
      db.close();
      return { errorName, errorMessage, unchanged, beforeRetry, retry };
    }, failure);
    expect(result.errorName).toBe({ 'invalid-json': 'LegacyMigrationError', abort: 'AbortError', quota: 'QuotaExceededError', readback: 'LegacyMigrationError' }[failure]);
    if (failure === 'invalid-json') expect(result.errorMessage).toContain('campus_os_tasks_v1');
    if (failure === 'readback') expect(result.errorMessage).toContain('回读核对失败');
    expect(result.unchanged).toBe(true);
    expect(result.beforeRetry).toEqual({});
    expect(result.retry).toBe('migrated');
  });
});

test('空库启动读取专注历史与徽章时，不生成专注或假连胜', async () => {
  await isolatedPage(async page => {
    const result = await page.evaluate(async () => {
      const { repository, openCampusDatabase, readDatabase, PomodoroHistoryService, evaluateFocusMilestones } = window.migrationTest;
      await repository.initialize();
      const history = PomodoroHistoryService.getHistory();
      const summary = evaluateFocusMilestones(history);
      const db = await openCampusDatabase();
      const domains = Object.keys(await readDatabase(db));
      db.close();
      return { history, domains, summary, storageLength: localStorage.length };
    });
    expect(result.history).toEqual([]);
    expect(result.domains).toEqual(['legacyMigration']);
    expect(result.summary).toMatchObject({ totalFocusMinutes: 0, unlockedCount: 0, currentDailyStreak: 0, longestDailyStreak: 0 });
    expect(result.storageLength).toBe(0);
  });
});
