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
  await expect(page.getByRole('button', { name: '换一题' })).toHaveCount(0);
  const nextButton = page.getByRole('button', { name: '下一题' });
  await expect(nextButton).toBeVisible();
  await expect(nextButton).not.toHaveClass(/secondary/);
  await page.goto('/#/learn');
  await expect(page.getByText('我的学习')).toBeVisible();
});

test('admin: maintenance page previews cleanup and triggers the scheduler', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  await page.goto('/#/admin/maintenance');
  await expect(page.getByRole('heading', { name: '运维 / 数据清理' })).toBeVisible();
  await page.getByRole('button', { name: '预览（dry run）' }).click();
  await expect(page.locator('pre').first()).toBeVisible();
  await page.getByRole('button', { name: 'daily', exact: true }).click();
  await expect(page.locator('pre').nth(1)).toBeVisible();
  await expect(page.locator('pre').nth(1)).toContainText('daily');
});

test('learner: opens a recheck task created by admin', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-recheck', type: 'single', dimension: '发布流程', difficulty: 1,
      prompt: 'E2E 抽考题：发布前需要评审吗？',
      options: ['需要', '不需要'], answer: '需要',
      explanation: '发布前需要评审', source: 'E2E 规范 §3', tags: ['e2e'], must_know: false,
    },
  });
  expect(create.status()).toBe(201);
  expect((await page.request.post('/api/questions/e2e-q-recheck/publish', { data: {} })).status()).toBe(200);
  const task = await page.request.post('/api/recheck', { data: { user_id: 'alice', question_ids: ['e2e-q-recheck'] } });
  expect(task.status()).toBe(201);

  await page.goto('/auth/dev-login?user=alice');
  await page.goto('/#/learn');
  await expect(page.getByRole('heading', { name: '我的抽考' })).toBeVisible();
  await page.getByRole('link', { name: '去作答' }).first().click();
  await expect(page.getByRole('heading', { name: '规范抽考' })).toBeVisible();
  await expect(page.getByText('E2E 抽考题：发布前需要评审吗？')).toBeVisible();
  await expect(page.getByRole('radio', { name: '需要', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '提交抽考' })).toBeVisible();
});

test('learner: submits a Feynman retelling', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-feynman', type: 'feynman', dimension: '数据安全', difficulty: 2,
      prompt: 'E2E 费曼题：请用自己的话解释生产凭据管理要求',
      answer: '凭据不得通过即时通讯传播，应使用受控的密钥管理',
      explanation: '凭据管理要求', source: 'E2E 规范 §4', tags: ['e2e'], must_know: false,
      rubric: ['不得通过即时通讯传播', '使用受控的密钥管理'],
    },
  });
  expect(create.status()).toBe(201);
  expect((await page.request.post('/api/questions/e2e-q-feynman/publish', { data: {} })).status()).toBe(200);

  await page.goto('/auth/dev-login?user=alice');
  await page.goto('/#/feynman');
  await expect(page.getByRole('heading', { name: '费曼复述' })).toBeVisible();
  await page.getByPlaceholder('题号（feynman 题）').fill('e2e-q-feynman');
  await page.getByPlaceholder('用你自己的话复述（20–2000 字）').fill('这是一段超过二十个字的费曼复述内容，用来验证提交流程是否正常工作。');
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.getByText(/已提交（#\d+）/)).toBeVisible();
});

test('learner: DingTalk deep link opens the exact question', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-deep', type: 'single', dimension: '审批流程', difficulty: 1,
      prompt: 'E2E 深链题：从钉钉推送点开应直接看到这道题',
      options: ['看到了', '没看到'], answer: '看到了',
      explanation: '深链应直达题目', source: 'E2E 规范 §5', tags: ['e2e'], must_know: false,
    },
  });
  expect(create.status()).toBe(201);
  expect((await page.request.post('/api/questions/e2e-q-deep/publish', { data: {} })).status()).toBe(200);

  await page.goto('/auth/dev-login?user=alice');
  await page.goto('/#/practice?question=e2e-q-deep');
  await expect(page.getByText('E2E 深链题：从钉钉推送点开应直接看到这道题')).toBeVisible();
  await expect(page.getByRole('button', { name: '提交' })).toBeVisible();
});

test('learner: sees source link before answering and can reorder an ordering question', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-order', type: 'ordering', dimension: '发布流程', difficulty: 2,
      prompt: 'E2E 排序题：请按正确顺序排列发布步骤',
      items: ['提交变更申请', '全量发布', '评审通过'], answer: ['提交变更申请', '评审通过', '全量发布'],
      explanation: '评审通过后才能发布', source: 'E2E 规范 §6.1',
      source_url: 'https://example.com/e2e-spec#6.1', tags: ['e2e'], must_know: true,
    },
  });
  expect(create.status()).toBe(201);
  expect((await page.request.post('/api/questions/e2e-q-order/publish', { data: {} })).status()).toBe(200);

  await page.goto('/auth/dev-login?user=alice');
  await page.goto('/#/practice?question=e2e-q-order');
  await expect(page.getByText('依据规范：E2E 规范 §6.1')).toBeVisible();
  const sourceLink = page.getByRole('link', { name: '查看规范条款' });
  await expect(sourceLink).toHaveAttribute('href', 'https://example.com/e2e-spec#6.1');
  await expect(sourceLink).toHaveAttribute('rel', 'noopener noreferrer');
  await page.getByRole('button', { name: '上移 评审通过' }).click();
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.locator('.ok')).toContainText('答对了');
});

test('learner: can select multiple answers on a multi-select question', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-multi', type: 'multi', dimension: '数据安全', difficulty: 2,
      prompt: 'E2E 多选题：以下哪些做法符合规范？',
      options: ['A: 使用受控密钥管理', 'B: 通过即时通讯发送密码', 'C: 定期轮换凭据'],
      answer: ['A: 使用受控密钥管理', 'C: 定期轮换凭据'],
      explanation: '凭据应受控管理并定期轮换', source: 'E2E 规范 §7', tags: ['e2e'], must_know: true,
    },
  });
  expect(create.status()).toBe(201);
  expect((await page.request.post('/api/questions/e2e-q-multi/publish', { data: {} })).status()).toBe(200);

  await page.goto('/auth/dev-login?user=alice');
  await page.goto('/#/practice?question=e2e-q-multi');
  const prompt = page.getByText('E2E 多选题：以下哪些做法符合规范？');
  await prompt.waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('label', { hasText: 'A: 使用受控密钥管理' }).locator('input').check();
  await page.locator('label', { hasText: 'C: 定期轮换凭据' }).locator('input').check();
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.locator('.ok')).toContainText('答对了');
});

test('learner: selecting an option by label matches a letter-keyed answer', async ({ page }) => {
  await page.goto('/auth/dev-login?user=admin');
  const create = await page.request.post('/api/questions', {
    data: {
      id: 'e2e-q-labeled', type: 'scenario', dimension: '客户沟通', difficulty: 2,
      prompt: 'E2E 标签题：客户要求跳过流程时怎么做？',
      options: ['A: 直接跳过流程', 'B: 走标准流程并说明风险', 'C: 让同事代走'],
      answer: 'B',
      explanation: '应走标准流程', source: 'E2E 规范 §8', tags: ['e2e'], must_know: true,
    },
  });
  expect(create.status()).toBe(201);
  expect((await page.request.post('/api/questions/e2e-q-labeled/publish', { data: {} })).status()).toBe(200);

  await page.goto('/auth/dev-login?user=alice');
  await page.goto('/#/practice?question=e2e-q-labeled');
  const prompt = page.getByText('E2E 标签题：客户要求跳过流程时怎么做？');
  await prompt.waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('label', { hasText: 'B: 走标准流程并说明风险' }).locator('input').check();
  await page.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.locator('.ok')).toContainText('答对了');
});
