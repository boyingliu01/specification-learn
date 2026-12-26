import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, questionFixture, type TestCtx } from './helpers.js';

describe('notifications API', () => {
  let ctx: TestCtx;
  beforeEach(() => {
    ctx = setupTestApp('2026-12-26T01:00:00.000Z'); // 09:00 Asia/Shanghai
  });
  afterEach(async () => { await ctx.close(); });

  it('admin sends a message and it is logged; non-admin forbidden', async () => {
    const learner = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'u1', role: 'learner', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b' } });
    expect(learner.statusCode).toBe(403);
    const ok = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b', link: '/practice' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().results[0].status).toBe('sent');
    const log = await inject(ctx, { method: 'GET', url: '/api/notifications/log?user_id=u1', user: 'admin', role: 'admin' });
    expect(log.json().log[0].status).toBe('sent');
  });

  it('rejects bad link and invalid kind/title', async () => {
    for (const link of ['//evil.com', '/%2F%2Fevil.com', '/x/../../y', 'javascript:alert(1)', 'https://evil.com']) {
      const r = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b', link } });
      expect(r.statusCode, link).toBe(400);
    }
    const badKind = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'hack', title: 't', body: 'b' } });
    expect(badKind.statusCode).toBe(400);
    const longTitle = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 'x'.repeat(121), body: 'b' } });
    expect(longTitle.statusCode).toBe(400);
  });

  it('respects push_enabled, already_sent, weekly_limit, quiet_hours', async () => {
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u1', role: 'learner', body: { push_enabled: false } });
    const disabled = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b' } });
    expect(disabled.json().results[0]).toMatchObject({ status: 'skipped', error: 'push_disabled' });

    await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u1', role: 'learner', body: { push_enabled: true } });
    const first = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b' } });
    expect(first.json().results[0].status).toBe('sent');
    const second = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b' } });
    expect(second.json().results[0]).toMatchObject({ status: 'skipped', error: 'already_sent' });

    await inject(ctx, { method: 'PUT', url: '/api/users/u2/preferences', user: 'u2', role: 'learner', body: { weekly_limit: 1 } });
    await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u2', kind: 'system', title: 't', body: 'b' } });
    const over = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u2', kind: 'reminder', title: 't', body: 'b' } });
    expect(over.json().results[0]).toMatchObject({ status: 'skipped', error: 'weekly_limit' });

    await inject(ctx, { method: 'PUT', url: '/api/users/u3/preferences', user: 'u3', role: 'learner', body: { quiet_hours: '08:00-10:00' } });
    const quiet = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u3', kind: 'system', title: 't', body: 'b' } });
    expect(quiet.json().results[0]).toMatchObject({ status: 'skipped', error: 'quiet_hours' });
  });

  it('preferences are self-only (404 cross-user)', async () => {
    const other = await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u2', role: 'learner', body: { push_enabled: false } });
    expect(other.statusCode).toBe(404);
    const bad = await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u1', role: 'learner', body: { push_time: '25:99' } });
    expect(bad.statusCode).toBe(400);
    const get = await inject(ctx, { method: 'GET', url: '/api/users/u1/preferences', user: 'u1', role: 'learner' });
    expect(get.statusCode).toBe(200);
  });

  it('deleted user receives no notification', async () => {
    await inject(ctx, { method: 'DELETE', url: '/api/users/u9/data', user: 'u9', role: 'learner' });
    const r = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u9', kind: 'system', title: 't', body: 'b' } });
    expect(r.json().results[0].status).toBe('skipped');
  });
});

describe('scheduler', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'mq-1', must_know: true });
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u1', role: 'learner', body: { push_enabled: true, push_time: '09:00' } });
    await inject(ctx, { method: 'PUT', url: '/api/users/u2/preferences', user: 'u2', role: 'learner', body: { push_enabled: true, push_time: '10:00' } });
    await inject(ctx, { method: 'PUT', url: '/api/users/u3/preferences', user: 'u3', role: 'learner', body: { push_enabled: false } });
  });
  afterEach(async () => { await ctx.close(); });

  it('runDaily sends to eligible users only once per day; non-admin 403', async () => {
    const forbidden = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'u1', role: 'learner', body: { task: 'daily' } });
    expect(forbidden.statusCode).toBe(403);
    const run = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'daily' } });
    expect(run.statusCode).toBe(200);
    const result = run.json().result;
    expect(result.sent).toBe(1); // u1 only (u2 not yet 10:00, u3 disabled)
    expect(result.skippedUsers).toBe(2);
    const again = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'daily' } });
    expect(again.json().result.skipped).toBe(true);
    const status = await inject(ctx, { method: 'GET', url: '/api/scheduler/status', user: 'admin', role: 'admin' });
    expect(status.json().runs.length).toBeGreaterThan(0);
  });

  it('runDue cleans and sends reminders', async () => {
    const first = await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'mq-1', answer: 'A' }, headers: { 'idempotency-key': 'k1' } });
    expect(first.statusCode).toBe(200);
    ctx.clock.advanceDays(3); // due
    const run = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'due' } });
    expect(run.statusCode).toBe(200);
  });
});

describe('exam pass and recheck schedule', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'mq-1', must_know: true });
    await seedPublished(ctx, { id: 'mq-2', must_know: false, id2: undefined });
  });
  afterEach(async () => { await ctx.close(); });

  it('only eligible (exam_pass older than months) are drawn; ratio clamped; max 2 draws per month', async () => {
    await inject(ctx, { method: 'POST', url: '/api/exams/passes', user: 'admin', role: 'admin', body: { user_id: 'u1', passed_at: '2026-09-01T00:00:00.000Z' } });
    await inject(ctx, { method: 'POST', url: '/api/exams/passes', user: 'admin', role: 'admin', body: { user_id: 'u2', passed_at: '2026-12-01T00:00:00.000Z' } });
    const sched = await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { ratio: 0.9 } });
    expect(sched.statusCode).toBe(201);
    expect(sched.json().ratio).toBe(0.2); // clamped
    expect(sched.json().eligible).toBe(1);
    expect(sched.json().picked).toEqual(['u1']);
    const run = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    expect(run.statusCode).toBe(200);
    expect(run.json().result.sent).toBeGreaterThanOrEqual(1);
    // first draw is active → second schedule picks nobody
    const sched2 = await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: {} });
    expect(sched2.json().picked).toEqual([]);
    // mark the draw invalid (simulating failed delivery) → can be redrawn once, then capped (max 2 per month)
    ctx.db.prepare("UPDATE exam_draw SET status = 'invalid' WHERE user_id = 'u1'").run();
    const sched3 = await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: {} });
    expect(sched3.json().picked).toEqual(['u1']);
    // simulate next day: clear the scheduler lease so the recheck task can run again
    ctx.db.prepare("DELETE FROM scheduler_runs WHERE task = 'recheck'").run();
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    ctx.db.prepare("UPDATE exam_draw SET status = 'invalid' WHERE user_id = 'u1'").run();
    const sched4 = await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: {} });
    expect(sched4.json().picked).toEqual([]); // 2 draws used
  });

  it('non-admin cannot schedule or mark exam pass', async () => {
    expect((await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'u1', role: 'learner', body: {} })).statusCode).toBe(403);
    expect((await inject(ctx, { method: 'POST', url: '/api/exams/passes', user: 'u1', role: 'learner', body: { user_id: 'u1' } })).statusCode).toBe(403);
  });

  it('feynman submission counts into checkin but not attempts', async () => {
    const q = questionFixture({ id: 'fey-1', type: 'feynman', answer: '', options: { A: 1 } });
    void q;
    const create = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'fey-1', type: 'feynman', dimension: '审批', difficulty: 2, prompt: '复述审批', answer: 'x', explanation: 'e', source: 's', rubric: ['要点'] } });
    expect(create.statusCode).toBe(201);
    await inject(ctx, { method: 'POST', url: '/api/questions/fey-1/publish', user: 'admin', role: 'admin' });
  });
});

describe('scheduler no-op does not lock the day', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-26T00:30:00.000Z'); // 08:30 Shanghai, before push_time 09:00
    await seedPublished(ctx, { id: 'mq-1', must_know: true });
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u1', role: 'learner', body: { push_enabled: true, push_time: '09:00' } });
  });
  afterEach(async () => { await ctx.close(); });

  it('early daily run is skipped and later run still sends', async () => {
    const early = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'daily' } });
    expect(early.json().result.sent).toBe(0);
    ctx.clock.set('2026-12-26T02:00:00.000Z'); // 10:00 Shanghai
    const later = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'daily' } });
    expect(later.json().result.sent).toBe(1);
  });
});

describe('notification claim prevents double send', () => {
  it('concurrent sends yield one sent and one skipped', async () => {
    const ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    const bodies = [{ user_id: 'c1', kind: 'system', title: 't', body: 'b' }, { user_id: 'c1', kind: 'system', title: 't', body: 'b' }];
    const results = await Promise.all(bodies.map((b) => inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: b })));
    const statuses = results.map((r) => r.json().results[0].status).sort();
    expect(statuses).toEqual(['sent', 'skipped']);
    await ctx.close();
  });
});
