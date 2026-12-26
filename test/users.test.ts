import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, setupTestApp, type TestCtx } from './helpers.js';

describe('users / identity resolution (v5)', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-27T01:00:00.000Z'); });
  afterEach(async () => { await ctx.close(); });

  it('register: 201, idempotent 200, user_id must equal union_id, role validation', async () => {
    const ok = await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'union-1' } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().user_id).toBe('union-1');
    expect(ok.json().role).toBe('learner');
    const again = await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'union-1', role: 'admin' } });
    expect(again.statusCode).toBe(200);
    expect(again.json().role).toBe('learner');
    const badUser = await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'union-2', user_id: 'other' } });
    expect(badUser.statusCode).toBe(400);
    const badRole = await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'union-3', role: 'root' } });
    expect(badRole.statusCode).toBe(400);
    const forbidden = await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'u1', role: 'learner', body: { union_id: 'union-4' } });
    expect(forbidden.statusCode).toBe(403);
  });

  it('list/get/role/disable/enable/resolve', async () => {
    await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'a1' } });
    const list = await inject(ctx, { method: 'GET', url: '/api/users?limit=10', user: 'admin', role: 'admin' });
    expect(list.json().users.length).toBe(1);
    expect(list.json().total).toBe(1);
    const badList = await inject(ctx, { method: 'GET', url: '/api/users?limit=abc', user: 'admin', role: 'admin' });
    expect(badList.statusCode).toBe(400);
    const get = await inject(ctx, { method: 'GET', url: '/api/users/a1', user: 'admin', role: 'admin' });
    expect(get.json().user_id).toBe('a1');
    expect((await inject(ctx, { method: 'GET', url: '/api/users/nope', user: 'admin', role: 'admin' })).statusCode).toBe(404);
    const setRole = await inject(ctx, { method: 'PUT', url: '/api/users/a1/role', user: 'admin', role: 'admin', body: { role: 'editor' } });
    expect(setRole.statusCode).toBe(200);
    expect(setRole.json().role).toBe('editor');
    const resolve = await inject(ctx, { method: 'POST', url: '/api/auth/resolve', user: 'admin', role: 'admin', body: { union_id: 'a1' } });
    expect(resolve.json()).toEqual({ user_id: 'a1', role: 'editor', status: 'active' });
    const unknown = await inject(ctx, { method: 'POST', url: '/api/auth/resolve', user: 'admin', role: 'admin', body: { union_id: 'zzz' } });
    expect(unknown.statusCode).toBe(404);
    await inject(ctx, { method: 'POST', url: '/api/users/a1/disable', user: 'admin', role: 'admin' });
    const disabledResolve = await inject(ctx, { method: 'POST', url: '/api/auth/resolve', user: 'admin', role: 'admin', body: { union_id: 'a1' } });
    expect(disabledResolve.statusCode).toBe(403);
    const disabledReq = await inject(ctx, { method: 'GET', url: '/api/admin/audit', user: 'a1', role: 'learner' });
    expect(disabledReq.statusCode).toBe(403);
    expect(disabledReq.json().error).toBe('account_disabled');
    await inject(ctx, { method: 'POST', url: '/api/users/a1/enable', user: 'admin', role: 'admin' });
    expect((await inject(ctx, { method: 'GET', url: '/api/practice/today', user: 'a1', role: 'learner' })).statusCode).toBe(200);
    // audit
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=user.role.change', user: 'admin', role: 'admin' });
    expect(audit.json().entries.length).toBe(1);
  });

  it('role authority: header cannot elevate, min(db,header), bootstrap works', async () => {
    await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'r1', role: 'learner' } });
    // DB learner but header admin → effective learner → admin endpoint 403
    const elevated = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'r1', role: 'admin', body: { id: 'x', type: 'single', dimension: 'd', difficulty: 1, prompt: 'p', answer: 'A', explanation: 'e', source: 's' } });
    expect(elevated.statusCode).toBe(403);
    // bootstrap admin works
    const boot = await inject(ctx, { method: 'GET', url: '/api/admin/audit', user: 'admin', role: 'admin' });
    expect(boot.statusCode).toBe(200);
    // unknown user header admin → learner → 403
    const nobody = await inject(ctx, { method: 'GET', url: '/api/admin/audit', user: 'nobody', role: 'admin' });
    expect(nobody.statusCode).toBe(403);
    // DB editor + header learner → learner (min)
    await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'r2', role: 'editor' } });
    const minRole = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'r2', role: 'learner', body: { id: 'y', type: 'single', dimension: 'd', difficulty: 1, prompt: 'p', answer: 'A', explanation: 'e', source: 's' } });
    expect(minRole.statusCode).toBe(403);
  });

  it('tombstone: deleted user request 403 account_deleted; register revives', async () => {
    await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'd1' } });
    await inject(ctx, { method: 'DELETE', url: '/api/users/d1/data', user: 'd1', role: 'learner' });
    const blocked = await inject(ctx, { method: 'GET', url: '/api/admin/audit', user: 'd1', role: 'learner' });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error).toBe('account_deleted');
    // tombstone bypass is self-only: deleted user cannot delete/read another user's data
    const crossDelete = await inject(ctx, { method: 'DELETE', url: '/api/users/u2/data', user: 'd1', role: 'learner' });
    expect(crossDelete.statusCode).toBe(403);
    const crossRead = await inject(ctx, { method: 'GET', url: '/api/users/u2/progress', user: 'd1', role: 'learner' });
    expect(crossRead.statusCode).toBe(403);
    const revive = await inject(ctx, { method: 'POST', url: '/api/users/register', user: 'admin', role: 'admin', body: { union_id: 'd1' } });
    expect(revive.statusCode).toBe(201);
    expect((await inject(ctx, { method: 'GET', url: '/api/practice/today', user: 'd1', role: 'learner' })).statusCode).toBe(200);
  });

  it('learning sessions: start/end/idempotent/single-active/other-user 404', async () => {
    const s1 = await inject(ctx, { method: 'POST', url: '/api/practice/sessions', user: 'u1', role: 'learner', body: { question_id: 'q1' } });
    expect(s1.statusCode).toBe(201);
    const id1 = s1.json().id;
    ctx.clock.advanceDays(0); // no movement; use fixed advance
    ctx.clock.set('2026-12-27T01:02:00.000Z');
    const end1 = await inject(ctx, { method: 'POST', url: `/api/practice/sessions/${id1}/end`, user: 'u1', role: 'learner' });
    expect(end1.json().duration_ms).toBe(120000);
    const idem = await inject(ctx, { method: 'POST', url: `/api/practice/sessions/${id1}/end`, user: 'u1', role: 'learner' });
    expect(idem.json().duration_ms).toBe(120000);
    const other = await inject(ctx, { method: 'POST', url: `/api/practice/sessions/${id1}/end`, user: 'u2', role: 'learner' });
    expect(other.statusCode).toBe(404);
    // single active: start two, first auto-ended
    const a = await inject(ctx, { method: 'POST', url: '/api/practice/sessions', user: 'u1', role: 'learner', body: {} });
    ctx.clock.set('2026-12-27T01:05:00.000Z');
    const b = await inject(ctx, { method: 'POST', url: '/api/practice/sessions', user: 'u1', role: 'learner', body: {} });
    const s = ctx.db.prepare('SELECT ended_at, duration_ms FROM learning_session WHERE id = ?').get(a.json().id) as any;
    expect(s.ended_at).toBeTruthy();
    expect(s.duration_ms).toBe(180000);
    expect(b.statusCode).toBe(201);
    const list = await inject(ctx, { method: 'GET', url: '/api/practice/sessions', user: 'u1', role: 'learner' });
    expect(list.json().sessions.length).toBeGreaterThanOrEqual(2);
  });

  it('bulk seed: 60 drafts; idempotent; admin only', async () => {
    const forbidden = await inject(ctx, { method: 'POST', url: '/api/questions/seed?bulk=1', user: 'u1', role: 'learner' });
    expect(forbidden.statusCode).toBe(403);
    const first = await inject(ctx, { method: 'POST', url: '/api/questions/seed?bulk=1', user: 'admin', role: 'admin' });
    expect(first.json().imported).toBe(60);
    expect(first.json().total).toBe(60);
    const second = await inject(ctx, { method: 'POST', url: '/api/questions/seed?bulk=1', user: 'admin', role: 'admin' });
    expect(second.json().imported).toBe(0);
    expect(second.json().skipped).toBe(60);
    const list = await inject(ctx, { method: 'GET', url: '/api/questions?status=draft', user: 'admin', role: 'admin' });
    expect(list.json().total).toBe(60);
    const mk = await inject(ctx, { method: 'GET', url: '/api/questions?must_know=true', user: 'admin', role: 'admin' });
    expect(mk.json().total).toBeGreaterThanOrEqual(10);
  });
});
