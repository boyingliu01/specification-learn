import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, setupTestApp, type TestCtx } from './helpers.js';

describe('feynman (v2)', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    const create = await inject(ctx, {
      method: 'POST', url: '/api/questions', user: 'admin', role: 'admin',
      body: { id: 'fey-1', type: 'feynman', dimension: '审批流程', difficulty: 2, prompt: '请用你自己的话解释为什么变更要走审批？', answer: 'x', explanation: 'e', source: 's', rubric: ['审批目的是风险控制', '加急通道', '回滚可追溯'], time_limit_sec: 60 },
    });
    expect(create.statusCode).toBe(201);
    await inject(ctx, { method: 'POST', url: '/api/questions/fey-1/publish', user: 'admin', role: 'admin' });
  });
  afterEach(async () => { await ctx.close(); });

  const submit = (user: string, text: string) => inject(ctx, {
    method: 'POST', url: '/api/feynman/submissions', user, role: 'learner',
    body: { user_id: user, question_id: 'fey-1', answer_text: text },
  });

  it('validates question type and text length', async () => {
    const nonFeynman = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 's-1', type: 'single', dimension: 'x', difficulty: 1, prompt: 'p', answer: 'A', explanation: 'e', source: 's' } });
    expect(nonFeynman.statusCode).toBe(201);
    await inject(ctx, { method: 'POST', url: '/api/questions/s-1/publish', user: 'admin', role: 'admin' });
    const wrongType = await inject(ctx, { method: 'POST', url: '/api/feynman/submissions', user: 'u1', role: 'learner', body: { question_id: 's-1', answer_text: '这是一个足够长的复述内容，用来测试字数限制与题型校验' } });
    expect(wrongType.statusCode).toBe(400);
    const tooShort = await submit('u1', '短');
    expect(tooShort.statusCode).toBe(400);
  });

  it('submits, samples (random=0 → sampled), enforces daily cap, and review flow', async () => {
    const r1 = await submit('u1', '因为审批能控制风险并留下可追溯记录，紧急时也有加急通道可以走。');
    expect(r1.statusCode).toBe(201);
    expect(r1.json().sampled).toBe(true); // random() = 0 < 0.1
    const id = r1.json().id;
    const get = await inject(ctx, { method: 'GET', url: `/api/feynman/submissions/${id}`, user: 'u1', role: 'learner' });
    expect(get.statusCode).toBe(200);
    const other = await inject(ctx, { method: 'GET', url: `/api/feynman/submissions/${id}`, user: 'u2', role: 'learner' });
    expect(other.statusCode).toBe(404);
    const queue = await inject(ctx, { method: 'GET', url: '/api/feynman/review-queue', user: 'admin', role: 'admin' });
    expect(queue.json().queue.length).toBe(1);
    const notAdmin = await inject(ctx, { method: 'POST', url: `/api/feynman/submissions/${id}/review`, user: 'u1', role: 'learner', body: { pass: true } });
    expect(notAdmin.statusCode).toBe(403);
    const review = await inject(ctx, { method: 'POST', url: `/api/feynman/submissions/${id}/review`, user: 'admin', role: 'admin', body: { pass: true, note: '覆盖要点' } });
    expect(review.statusCode).toBe(200);
    const stats = await inject(ctx, { method: 'GET', url: '/api/feynman/u1/stats', user: 'u1', role: 'learner' });
    expect(stats.json()).toMatchObject({ total: 1, sampled: 1, approved: 1 });
    // daily cap 3
    await submit('u1', '第二条复述内容：审批流程是为了把风险提前暴露，并保证可回滚和可追溯。');
    await submit('u1', '第三条复述内容：紧急变更可以走加急通道，但仍然不能跳过审批环节本身。');
    const fourth = await submit('u1', '第四条复述内容：超过每日上限应当被拒绝，并提示稍后再来。');
    expect(fourth.statusCode).toBe(429);
  });

  it('practice today does not include feynman questions', async () => {
    const today = await inject(ctx, { method: 'GET', url: '/api/practice/today', user: 'u1', role: 'learner' });
    expect(today.json().questions.some((q: any) => q.type === 'feynman')).toBe(false);
  });
});

describe('feynman assist (v5)', () => {
  it('heuristic covers/missing/ownWords and assist does not change status', async () => {
    const ctx = setupTestApp('2026-12-27T01:00:00.000Z');
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'fa-1', type: 'feynman', dimension: '审批流程', difficulty: 2, prompt: '复述变更审批', answer: 'x', explanation: 'e', source: 's', rubric: ['风险控制', '加急通道', '回滚可追溯'], time_limit_sec: 60 } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fa-1/publish', user: 'admin', role: 'admin' });
    const sub = await inject(ctx, { method: 'POST', url: '/api/feynman/submissions', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'fa-1', answer_text: '因为审批是风险控制的一部分，紧急时也可以走加急通道，并且能回滚可追溯。' } });
    const id = sub.json().id;
    const assist = await inject(ctx, { method: 'POST', url: `/api/feynman/submissions/${id}/assist`, user: 'admin', role: 'admin' });
    expect(assist.statusCode).toBe(200);
    const a = assist.json().assist;
    expect(a.mode).toBe('heuristic');
    expect(a.coversPoints.length).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(a.missing)).toBe(true);
    expect(typeof a.isOwnWords).toBe('boolean');
    // status unchanged
    const after = await inject(ctx, { method: 'GET', url: `/api/feynman/submissions/${id}`, user: 'u1', role: 'learner' });
    expect(after.json().status).toBe('pending');
    // sanitize: oversize note truncated
    const { sanitizeAssist } = await import('../src/services/feynman-reviewer.js');
    const clean = sanitizeAssist({ coversPoints: ['a'.repeat(200)], missing: [], isOwnWords: true, note: 'n'.repeat(900) });
    expect(clean.note.length).toBe(500);
    expect(clean.coversPoints).toEqual([]);
    const { LlmReviewer, HeuristicReviewer } = await import('../src/services/feynman-reviewer.js');
    const failingFetch = (async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch;
    const reviewer = new LlmReviewer({ ...ctx.app ? {} : {}, llmEndpoint: 'https://llm.example/v1', llmFetch: failingFetch } as any, new HeuristicReviewer());
    const res = await reviewer.check('审批是风险控制，也有加急通道。', ['风险控制', '加急通道']);
    expect(res.mode).toBe('heuristic');
    await ctx.close();
  });
});
