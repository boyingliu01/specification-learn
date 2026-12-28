import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('recheck mine + recommend attempts', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-29T00:00:00.000Z');
    await seedPublished(ctx, { id: 'rq-1', prompt: 'p1' });
    await seedPublished(ctx, { id: 'rq-2', prompt: 'p2' });
    await seedPublished(ctx, { id: 'rq-3', prompt: 'p3' });
    await seedPublished(ctx, { id: 'rq-4', prompt: 'p4', must_know: false });
    await seedPublished(ctx, { id: 'rq-5', prompt: 'p5', must_know: false });
  });
  afterEach(async () => { await ctx.close(); });

  it('GET /api/recheck/mine lists only my recheck tasks', async () => {
    const created = await inject(ctx, { method: 'POST', url: '/api/recheck', user: 'admin', role: 'admin', body: { user_id: 'u1', question_ids: ['rq-1'] } });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: number }).id;
    const mine = await inject(ctx, { method: 'GET', url: '/api/recheck/mine', user: 'u1', role: 'learner' });
    expect(mine.statusCode).toBe(200);
    expect(mine.json().tasks).toEqual([{ id, scheduled_at: expect.any(String), status: 'pending', question_count: 1 }]);
    const other = await inject(ctx, { method: 'GET', url: '/api/recheck/mine', user: 'u2', role: 'learner' });
    expect(other.json().tasks).toEqual([]);
  });

  it('recommended questions can be attempted with source=recommend; other out-of-queue questions remain 403', async () => {
    const today = await inject(ctx, { method: 'GET', url: '/api/practice/today?limit=3', user: 'u1', role: 'learner' });
    const todayIds = new Set(today.json().questions.map((q: { id: string }) => q.id));
    const rec = await inject(ctx, { method: 'GET', url: '/api/practice/recommend', user: 'u1', role: 'learner' });
    const item = rec.json().items.find((i: { id: string }) => !todayIds.has(i.id));
    expect(item).toBeTruthy();
    // Not in today's queue (5 questions, queue limit 3). Plain attempt is rejected; recommend source is allowed.
    const plain = await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { question_id: item.id, answer: 'B' }, headers: { 'idempotency-key': 'k-plain' } });
    expect(plain.statusCode).toBe(403);
    const ok = await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { question_id: item.id, answer: 'B', source: 'recommend' }, headers: { 'idempotency-key': 'k-rec' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toHaveProperty('correct');
  });
});
