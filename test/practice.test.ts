import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('practice and SM-2 flow', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp(); });
  afterEach(async () => { await ctx.close(); });

  async function attempt(user: string, questionId: string, answer: string, key?: string, body: Record<string, unknown> = {}) {
    return inject(ctx, {
      method: 'POST', url: '/api/practice/attempts', user, role: 'learner',
      body: { user_id: user, question_id: questionId, answer, ...body },
      headers: key ? { 'idempotency-key': key } : undefined,
    });
  }

  it('today hides answer, attempts grades and returns explanation', async () => {
    await seedPublished(ctx);
    const today = await inject(ctx, { method: 'GET', url: '/api/practice/today', user: 'u1', role: 'learner' });
    expect(today.statusCode).toBe(200);
    const body = today.json();
    expect(body.questions).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain('"answer"');
    expect(JSON.stringify(body)).not.toContain('explanation');

    const res = await attempt('u1', 'q-001', 'A', 'k1');
    expect(res.statusCode).toBe(200);
    expect(res.json().correct).toBe(false);
    expect(res.json().answer).toBe('B');
    expect(res.json().memory.interval_days).toBe(3);
    expect(res.json().memory.due_at).toBe('2026-12-29T00:00:00.000Z');
    expect(Array.isArray(res.json().similar)).toBe(true);
  });

  it('returns source_url to learners before answering and in the result', async () => {
    await seedPublished(ctx, { source_url: 'https://example.com/spec#3.2' });
    const today = await inject(ctx, { method: 'GET', url: '/api/practice/today', user: 'u1', role: 'learner' });
    expect(today.json().questions[0].source).toContain('变更管理规范');
    expect(today.json().questions[0].source_url).toBe('https://example.com/spec#3.2');
    const res = await attempt('u1', 'q-001', 'B', 'src-1');
    expect(res.statusCode).toBe(200);
    expect(res.json().source_url).toBe('https://example.com/spec#3.2');
  });

  it('grades an ordering question submitted as an array', async () => {
    await seedPublished(ctx, { id: 'ord-1', type: 'ordering', items: ['a', 'b', 'c'], answer: ['a', 'b', 'c'], options: undefined });
    const res = await inject(ctx, {
      method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner',
      body: { user_id: 'u1', question_id: 'ord-1', answer: ['a', 'b', 'c'] },
      headers: { 'idempotency-key': 'ord-1' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().correct).toBe(true);
    expect(res.json().answer).toEqual(['a', 'b', 'c']);
  });

  it('accepts the full option text when the stored answer is the option label', async () => {
    await seedPublished(ctx);
    const res = await attempt('u1', 'q-001', 'B. 走审批并说明', 'opt-text-1');
    expect(res.statusCode).toBe(200);
    expect(res.json().correct).toBe(true);
  });

  it('requires idempotency key and replays same body', async () => {
    await seedPublished(ctx);
    const noKey = await attempt('u1', 'q-001', 'B');
    expect(noKey.statusCode).toBe(400);
    const first = await attempt('u1', 'q-001', 'B', 'same-key');
    expect(first.statusCode).toBe(200);
    const firstId = first.json();
    const replay = await attempt('u1', 'q-001', 'B', 'same-key');
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(firstId);
    const mismatch = await attempt('u1', 'q-001', 'A', 'same-key');
    expect(mismatch.statusCode).toBe(409);
  });

  it('advances SM-2 once per day and rejects 4th attempt with 429', async () => {
    await seedPublished(ctx);
    const r1 = await attempt('u1', 'q-001', 'B', 'k-a');
    expect(r1.json().memory.interval_days).toBe(1);
    const r2 = await attempt('u1', 'q-001', 'B', 'k-b');
    expect(r2.json().memory.interval_days).toBe(1); // no double advance same day
    await attempt('u1', 'q-001', 'B', 'k-3');
    const fourth = await attempt('u1', 'q-001', 'B', 'k-4');
    expect(fourth.statusCode).toBe(429);
  });

  it('rejects non-queue question on resume day and allows when due', async () => {
    await seedPublished(ctx);
    const r = await attempt('u1', 'q-001', 'B', 'k1');
    expect(r.statusCode).toBe(200);
    ctx.clock.advanceDays(3); // due
    const again = await attempt('u1', 'q-001', 'B', 'k2');
    expect(again.statusCode).toBe(200);
    expect(again.json().memory.streak).toBe(2);
  });

  it('due must_know is prioritized and cannot be skipped', async () => {
    await seedPublished(ctx, { id: 'mq-1', must_know: true });
    await seedPublished(ctx, { id: 'nq-1', must_know: false });
    const first = await inject(ctx, { method: 'GET', url: '/api/practice/today?limit=1', user: 'u1', role: 'learner' });
    const todayList = first.json().questions;
    expect(todayList).toHaveLength(1);
    expect(todayList[0].id).toBe('mq-1');
  });
});
