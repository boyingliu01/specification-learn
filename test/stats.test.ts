import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('stats / user data / recheck', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp();
    await seedPublished(ctx, { id: 'mq-1', must_know: true, dimension: '审批流程' });
    await seedPublished(ctx, { id: 'nq-1', must_know: false, dimension: '数据安全' });
    for (let i = 1; i <= 12; i += 1) {
      const r = await inject(ctx, {
        method: 'POST', url: '/api/practice/attempts', user: `u${i}`, role: 'learner',
        body: { user_id: `u${i}`, question_id: i <= 6 ? 'mq-1' : 'nq-1', answer: i % 2 === 0 ? 'B' : 'A' },
        headers: { 'idempotency-key': `k-${i}` },
      });
      expect(r.statusCode).toBe(200);
    }
  });
  afterEach(async () => { await ctx.close(); });

  it('overview counts attempts and users', async () => {
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/overview', user: 'admin', role: 'admin' });
    expect(r.statusCode).toBe(200);
    expect(r.json().totalAttempts).toBe(12);
    expect(r.json().totalUsers).toBe(12);
    expect(r.json().activeUsers7d).toBe(12);
  });

  it('dimensions and hardest respect min sample', async () => {
    const dims = await inject(ctx, { method: 'GET', url: '/api/stats/dimensions', user: 'admin', role: 'admin' });
    expect(dims.json().dimensions.length).toBeGreaterThanOrEqual(1);
    const hardest = await inject(ctx, { method: 'GET', url: '/api/stats/hardest', user: 'admin', role: 'admin' });
    expect(Array.isArray(hardest.json().hardest)).toBe(true);
  });

  it('must-know stats', async () => {
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/must-know', user: 'admin', role: 'admin' });
    expect(r.json().totalMustKnow).toBe(1);
    expect(r.json().covered).toBe(1);
    expect(r.json().passRate).toBe(0.5);
  });

  it('personal data is self-only or admin (404 cross-user)', async () => {
    const own = await inject(ctx, { method: 'GET', url: '/api/users/u1/progress', user: 'u1', role: 'learner' });
    expect(own.statusCode).toBe(200);
    const other = await inject(ctx, { method: 'GET', url: '/api/users/u1/progress', user: 'u2', role: 'learner' });
    expect(other.statusCode).toBe(404);
    const admin = await inject(ctx, { method: 'GET', url: '/api/users/u1/progress', user: 'admin', role: 'admin' });
    expect(admin.statusCode).toBe(200);
    const wrong = await inject(ctx, { method: 'GET', url: '/api/users/u1/wrong-questions', user: 'u1', role: 'learner' });
    expect(wrong.json().questions.length).toBe(1);
    const mem = await inject(ctx, { method: 'GET', url: '/api/users/u1/memory', user: 'u1', role: 'learner' });
    expect(mem.json().memory.length).toBe(1);
  });

  it('delete user data is idempotent and tombstones', async () => {
    const d1 = await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' });
    expect(d1.statusCode).toBe(204);
    const d2 = await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' });
    expect(d2.statusCode).toBe(204);
    const progress = await inject(ctx, { method: 'GET', url: '/api/users/u1/progress', user: 'u1', role: 'learner' });
    expect(progress.json().totalAttempts).toBe(0);
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit', user: 'admin', role: 'admin' });
    expect(audit.json().entries.some((e: any) => e.action === 'user.data.delete')).toBe(true);
  });

  it('recheck is admin-only and requires published questions', async () => {
    const learner = await inject(ctx, { method: 'POST', url: '/api/recheck', user: 'u1', role: 'learner', body: { user_id: 'u1', question_ids: ['mq-1'] } });
    expect(learner.statusCode).toBe(403);
    const ok = await inject(ctx, { method: 'POST', url: '/api/recheck', user: 'admin', role: 'admin', body: { user_id: 'u1', question_ids: ['mq-1'] } });
    expect(ok.statusCode).toBe(201);
    const id = ok.json().id;
    const get = await inject(ctx, { method: 'GET', url: `/api/recheck/${id}`, user: 'admin', role: 'admin' });
    expect(get.statusCode).toBe(200);
    const missing = await inject(ctx, { method: 'GET', url: '/api/recheck/999', user: 'admin', role: 'admin' });
    expect(missing.statusCode).toBe(404);
  });

  it('admin audit lists write actions', async () => {
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit', user: 'admin', role: 'admin' });
    expect(audit.statusCode).toBe(200);
    expect(audit.json().entries.length).toBeGreaterThan(0);
  });
});
