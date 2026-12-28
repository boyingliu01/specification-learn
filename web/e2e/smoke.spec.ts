import { expect, test } from '@playwright/test';

test('health is ok and anonymous users land on the login page', async ({ page }) => {
  const health = await page.request.get('/api/health');
  expect(health.status()).toBe(200);
  const body = await health.json();
  expect(body.ok).toBe(true);
  await page.goto('/');
  await expect(page).toHaveURL(/#\/login$/);
  await expect(page.getByText('开发/演示登录')).toBeVisible();
  await expect(page.getByText('使用钉钉登录')).toHaveCount(0);
});

test('admin: login, create/publish a question, search it, and see registered users', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  await expect(page.getByText('admin · admin')).toBeVisible();

  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-1', type: 'single', dimension: '审批流程', difficulty: 2,
      prompt: 'E2E 测试题：客户要求跳过审批怎么办？',
      options: ['A: 直接跳过', 'B: 走审批但说明风险并给加急通道'], answer: 'B',
      explanation: '走审批并说明风险', source: 'E2E 规范 §1', tags: ['e2e'], must_know: false,
    },
  });
  expect(create.status()).toBe(201);
  const publish = await page.request.post('/api/questions/e2e-q-1/publish', { data: {} });
  expect(publish.status()).toBe(200);

  await page.goto('/#/admin/questions');
  await page.getByPlaceholder('题干/解析/来源/标签').fill('E2E 测试题');
  await page.getByRole('button', { name: '查询' }).click();
  await expect(page.locator('table')).toContainText('e2e-q-1');

  const reg = await page.request.post('/api/users/register', { data: { union_id: 'e2e-user', user_id: 'e2e-user', role: 'learner' } });
  expect([200, 201]).toContain(reg.status());
  await page.goto('/#/admin/users');
  await expect(page.locator('table')).toContainText('e2e-user');
});

test('learner: answer today\'s question and see progress on the learning page', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-2', type: 'single', dimension: '数据安全', difficulty: 1,
      prompt: 'E2E：可以把生产库密码发给同事吗？',
      options: ['可以', '不可以'], answer: '不可以',
      explanation: '凭据不得通过即时通讯传播', source: 'E2E 规范 §2', tags: ['e2e'], must_know: true,
    },
  });
  expect(create.status()).toBe(201);
  expect((await page.request.post('/api/questions/e2e-q-2/publish', { data: {} })).status()).toBe(200);

  await page.goto('/auth/dev-login?user=alice');
  await page.goto('/#/practice');
  await expect(page.getByText('E2E：可以把生产库密码发给同事吗？')).toBeVisible();
  await page.locator('label', { hasText: '不可以' }).locator('input').check();
  await page.getByRole('button', { name: '提交' }).click();
  await expect(page.locator('.ok')).toContainText('答对了');
  await page.goto('/#/learn');
  await expect(page.getByText('我的学习')).toBeVisible();
});
