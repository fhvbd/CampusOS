import { expect, test } from '@playwright/test';
import { INITIAL_COURSES, INITIAL_TASKS } from '../../src/mockData';

test.use({ timezoneId: 'America/Los_Angeles' });

test('课程、待办和搜索弹窗在重开及切换对象时清空旧草稿', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /hook/i.test(message.text())) errors.push(message.text());
  });
  await page.goto('/tests/e2e/fixtures/modals.html');
  const switchTo = (mode: string) => page.locator(`#${mode}`).evaluate((button: HTMLButtonElement) => button.click());
  const forms = [
    { kind: 'course', field: page.getByPlaceholder('例如：高等数学 (上)'), a: INITIAL_COURSES[0].course_name, b: INITIAL_COURSES[1].course_name },
    { kind: 'task', field: page.getByPlaceholder(/^例如：周五计算机网络/), a: INITIAL_TASKS[0].title, b: INITIAL_TASKS[1].title },
  ];

  for (const { kind, field, a, b } of forms) {
    await switchTo(`${kind}-new`);
    await expect(field).toHaveValue('');
    await field.fill('新建草稿');
    await switchTo('closed');
    await expect(field).toHaveCount(0);
    await switchTo(`${kind}-a`);
    if (kind === 'course') await page.getByRole('button', { name: '编辑信息' }).click();
    await expect(field).toHaveValue(a);
    await field.fill('编辑 A 的草稿');
    await switchTo(`${kind}-b`);
    if (kind === 'course') await page.getByRole('button', { name: '编辑信息' }).click();
    await expect(field).toHaveValue(b);
    await switchTo(`${kind}-new`);
    await expect(field).toHaveValue('');
    await switchTo(`${kind}-a`);
    if (kind === 'course') await page.getByRole('button', { name: '编辑信息' }).click();
    await expect(field).toHaveValue(a);
    await switchTo('closed');
  }

  const query = page.getByPlaceholder(/^搜索课程/);
  await switchTo('search');
  await query.fill('高等数学');
  await expect(query).toHaveValue('高等数学');
  await switchTo('closed');
  await expect(query).toHaveCount(0);
  await switchTo('search');
  await expect(query).toHaveValue('');
  expect(errors).toEqual([]);
});

test('待办文本截止时间按上海语义保存为次日零点或当天截止', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/modals.html');
  for (const [input, saved] of [['2026-09-25 24:00', '2026-09-26 00:00'], ['2026-09-25', '2026-09-25']]) {
    await page.locator('#task-new').click();
    await page.getByPlaceholder(/^例如：周五计算机网络/).fill('作业');
    await page.getByRole('button', { name: '自定义文本格式' }).click();
    await page.getByPlaceholder(/^例如：2026-09-05/).fill(input);
    await page.getByRole('button', { name: '保存待办', exact: true }).click();
    await expect(page.getByLabel('保存的截止日期')).toHaveText(saved);
  }
});
