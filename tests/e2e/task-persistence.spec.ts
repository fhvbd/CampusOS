import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('新建待办、标记完成后，刷新仍显示为已完成', async ({ page }) => {
  const title = `阶段 0 回归待办 ${randomUUID()}`;
  const taskList = page.locator('div.glass-panel').filter({
    has: page.getByRole('heading', { name: '待办任务清单', exact: true }),
  });
  const taskRow = taskList.locator('div[draggable]').filter({
    has: page.getByText(title, { exact: true }),
  });
  const completedFilter = taskList.getByRole('button', { name: '已完成', exact: true });

  await test.step('新建待办', async () => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await taskList.getByRole('button', { name: /^新建学习\/作业待办/ }).click();
    await page.getByPlaceholder(/^例如：周五计算机网络/).fill(title);
    await page.getByRole('button', { name: '保存待办', exact: true }).click();
    await expect(taskRow).toBeVisible();
  });

  await test.step('标记完成并检查已完成列表', async () => {
    await taskRow.getByTitle('标记为已完成', { exact: true }).click();
    await expect(taskRow).toHaveCount(0);
    await completedFilter.click();
    await expect(taskRow.getByTitle('标记为未完成', { exact: true })).toBeVisible();
  });

  await test.step('刷新并确认完成状态保留', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await completedFilter.click();
    await expect(taskRow.getByTitle('标记为未完成', { exact: true })).toBeVisible();
  });
});
