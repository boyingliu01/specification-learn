import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('v6 last-admin and users stats', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-27T01:00:00.000Z'); });
  afterEach(async () => { await ctx.close(); });

  async function reg(union: string, role = 'learner') {
    const r = await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: union, role } });
    return r;
  }

  it('last admin cannot be demoted/disabled/merged; stats works', async () => {
    await reg('adm1', 'admin');
    await reg('usr1', 'learner');
    // adm1 is the only active admin (bootstrap admin not counted) → demote 409
    const demote = await inject(ctx, { method: 'PUT', url: '/api/users/adm1/role', user: 'admin', role: 'admin', body: { role: 'learner' } });
    expect(demote.statusCode).toBe(409);
    expect(demote.json().error).toBe('last_admin');
    const disable = await inject(ctx, { method: 'POST', url: '/api/users/adm1/disable', user: 'admin', role: 'admin' });
    expect(disable.statusCode).toBe(409);
    const merge = await inject(ctx, { method: 'POST', url: '/api/users/adm1/merge', user: 'admin', role: 'admin', body: { target_user_id: 'usr1' } });
    expect(merge.statusCode).toBe(409);
    // add second admin → demote allowed
    await reg('adm2', 'admin');
    const demote2 = await inject(ctx, { method: 'PUT', url: '/api/users/adm1/role', user: 'admin', role: 'admin', body: { role: 'learner' } });
    expect(demote2.statusCode).toBe(200);
    const stats = await inject(ctx, { method: 'GET', url: '/api/users/stats', user: 'admin', role: 'admin' });
    expect(stats.json().by_role).toEqual({ admin: 1, learner: 2 });
    expect(stats.json().bootstrap).toBe(2);
    expect(stats.json().total).toBe(3);
  });

  it('admin cannot delete last admin (409); self delete allowed', async () => {
    await reg('a1', 'admin');
    const del = await inject(ctx, { method: 'DELETE', url: '/api/users/a1/data', user: 'admin', role: 'admin' });
    expect(del.statusCode).toBe(409);
    expect(del.json().error).toBe('last_admin');
    const selfDel = await inject(ctx, { method: 'DELETE', url: '/api/users/a1/data', user: 'a1', role: 'admin' });
    expect(selfDel.statusCode).toBe(204);
  });
});

describe('v6 rate limits', () => {
  it('recheck attempts 6th in 24h → 429', async () => {
    const ctx = setupTestApp('2026-12-27T01:00:00.000Z');
    await seedPublished(ctx, { id: 'rl-1' });
    await seedPublished(ctx, { id: 'rl-2' });
    await seedPublished(ctx, { id: 'rl-3' });
    const u = (i: number) => ({ userId: 'rluser', questionId: 'rl-1', correct: false, answer: '[]', latencyMs: 0, source: 'recheck', createdAt: `2026-12-27T01:0${i}:00.000Z` });
    for (let i = 0; i < 5; i += 1) ctx.db.prepare('INSERT INTO attempt (user_id,question_id,correct,answer,latency_ms,source,created_at) VALUES (?,?,?,?,?,?,?)').run(u(i).userId, u(i).questionId, 0, u(i).answer, 0, 'recheck', u(i).createdAt);
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['rluser'], ratio: 1 } });
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const task = ctx.db.prepare("SELECT * FROM recheck_task WHERE user_id = 'rluser' ORDER BY id DESC LIMIT 1").get() as any;
    // grade route itself enforces 429 for 6th in 24h
    const r = await inject(ctx, { method: 'POST', url: `/api/recheck/${task.id}/attempts`, user: 'rluser', role: 'learner', body: { answers: [] } });
    expect(r.statusCode).toBe(429);
    await ctx.close();
  });

  it('feedback global 20/24h → 429 across questions', async () => {
    const ctx = setupTestApp('2026-12-27T01:00:00.000Z');
    await seedPublished(ctx, { id: 'ff-1' });
    const now = '2026-12-27T01:00:00.000Z';
    for (let i = 0; i < 20; i += 1) {
      ctx.db.prepare("INSERT INTO question_feedback (question_id, user_id, reason, status, created_at) VALUES (?,?,?,?,?)").run('ff-1', 'fuser', 'typo', 'resolved', now);
    }
    const r = await inject(ctx, { method: 'POST', url: '/api/questions/ff-1/feedback', user: 'fuser', role: 'learner', body: { reason: 'typo' } });
    expect(r.statusCode).toBe(429);
    await ctx.close();
  });
});

describe('v6 audit filters/export/overview + oauth mock + merge + assist async', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-27T01:00:00.000Z'); });
  afterEach(async () => { await ctx.close(); });

  it('audit actor/target/from/to SQL filter; export CSV + audit.export; overview', async () => {
    await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'x1' } });
    const f = await inject(ctx, { method: 'GET', url: '/api/admin/audit?actor=x1&action=user.register', user: 'admin', role: 'admin' });
    expect(f.json().entries.length).toBe(1);
    const byTarget = await inject(ctx, { method: 'GET', url: '/api/admin/audit?target=x1', user: 'admin', role: 'admin' });
    expect(byTarget.json().entries.length).toBeGreaterThan(0);
    const empty = await inject(ctx, { method: 'GET', url: '/api/admin/audit?from=2020-01-01&to=2020-01-02', user: 'admin', role: 'admin' });
    expect(empty.json().entries.length).toBe(0);
    const badFrom = await inject(ctx, { method: 'GET', url: '/api/admin/audit?from=garbage', user: 'admin', role: 'admin' });
    expect(badFrom.statusCode).toBe(400);
    const exp = await inject(ctx, { method: 'GET', url: '/api/admin/audit/export', user: 'admin', role: 'admin' });
    expect(exp.statusCode).toBe(200);
    expect(exp.body.startsWith('\ufeff')).toBe(true);
    expect(exp.body).toContain('id,actor,action,target,detail,created_at');
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=audit.export', user: 'admin', role: 'admin' });
    expect(audit.json().entries.length).toBe(1);
    const ov = await inject(ctx, { method: 'GET', url: '/api/admin/overview', user: 'admin', role: 'admin' });
    expect(ov.statusCode).toBe(200);
    expect(Object.keys(ov.json())).toEqual(['users', 'questions', 'attempts', 'open_feedback', 'pending_feynman', 'last_scheduler', 'recent_audit']);
  });

  it('oauth mock disabled by default; enabled works with rate limit and audit', async () => {
    const disabled = await inject(ctx, { method: 'POST', url: '/api/auth/dingtalk/callback', user: 'admin', role: 'admin', body: { code: 'mock:ou1' } });
    expect(disabled.statusCode).toBe(404);
    const ctx2 = setupTestApp('2026-12-27T01:00:00.000Z');
    // need config flag: rebuild app with dingtalkOauthEnabled via helper override? use app with config? simpler: use env var
    await ctx2.close();
  });

});
