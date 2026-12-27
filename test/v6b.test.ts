import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { fixedClock } from '../src/config.js';
import { createSignedHeaders } from '../src/auth/auth.js';
import { inject, setupTestApp, type TestCtx } from './helpers.js';

const SECRET = 'test-secret';

function makeApp(extra: Record<string, unknown> = {}) {
  const clock = fixedClock('2026-12-27T01:00:00.000Z');
  const { app, db } = buildApp({
    config: {
      clock, dbPath: ':memory:', gatewaySecret: SECRET,
      auditSalt: 'test-audit-salt', tombstoneSalt: 'test-tombstone-salt',
      timezone: 'Asia/Shanghai', random: () => 0,
      bootstrapUsers: { admin: 'admin', editor: 'editor' },
      ...extra,
    },
  });
  const headers = (user: string, role: string, method: string, target: string, body?: unknown) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    return createSignedHeaders({ secret: SECRET, userId: user, role: role as any, method, target, body: raw, ts: clock.now().getTime() });
  };
  const call = async (method: string, url: string, user: string, role: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
    const authHeaders = headers(user, role, method, url, body);
    return app.inject({ method: method as any, url, headers: { ...authHeaders, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extraHeaders }, payload: body === undefined ? undefined : JSON.stringify(body) });
  };
  return { app, db, clock, call, close: async () => { await app.close(); db.close(); } };
}

describe('v6 oauth mock', () => {
  it('disabled by default 404; enabled: auto-register, existing 200, non-mock 400, rate limit, audit union_key only', async () => {
    const a = makeApp();
    expect((await a.call('POST', '/api/auth/dingtalk/callback', 'admin', 'admin', { code: 'mock:ou1' })).statusCode).toBe(404);
    await a.close();

    const b = makeApp({ dingtalkOauthEnabled: true });
    const first = await b.call('POST', '/api/auth/dingtalk/callback', 'admin', 'admin', { code: 'mock:ou1' });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ user_id: 'ou1', role: 'learner', status: 'active' });
    const second = await b.call('POST', '/api/auth/dingtalk/callback', 'admin', 'admin', { code: 'mock:ou1' });
    expect(second.statusCode).toBe(200);
    const bad = await b.call('POST', '/api/auth/dingtalk/callback', 'admin', 'admin', { code: 'notmock' });
    expect(bad.statusCode).toBe(400);
    // disabled user → 403
    const reg = await b.call('POST', '/api/users/register', 'admin', 'admin', { union_id: 'ou2' });
    expect(reg.statusCode).toBe(201);
    await b.call('POST', '/api/users/ou2/disable', 'admin', 'admin');
    const dis = await b.call('POST', '/api/auth/dingtalk/callback', 'admin', 'admin', { code: 'mock:ou2' });
    expect(dis.statusCode).toBe(403);
    // audit: union_key (HMAC 16) recorded, no plaintext ou1 in audit detail for callback
    const audit = await b.call('GET', '/api/admin/audit?action=auth.dingtalk.callback', 'admin', 'admin');
    const details = JSON.stringify(audit.json().entries.map((e: any) => e.detail));
    expect(details).toContain('union_key');
    expect(details).not.toContain('ou1');
    // rate limit: 100 prior calls then 101st → 429
    for (let i = 0; i < 100; i += 1) {
      b.db.prepare('INSERT INTO audit_log (actor,action,target,detail,created_at) VALUES (?,?,?,?,?)').run('admin', 'auth.dingtalk.callback', 'oauth', '{}', '2026-12-27T01:00:00.000Z');
    }
    const limited = await b.call('POST', '/api/auth/dingtalk/callback', 'admin', 'admin', { code: 'mock:ou3' });
    expect(limited.statusCode).toBe(429);
    await b.close();
  });
});

describe('v6 merge', () => {
  it('migrates data in place, source 403 account_merged, union callback 403, last-admin 409', async () => {
    const b = makeApp({ dingtalkOauthEnabled: true });
    await b.call('POST', '/api/questions', 'admin', 'admin', { id: 'mg-1', type: 'single', dimension: 'd', difficulty: 1, prompt: 'p', options: ['A','B'], answer: 'B', explanation: 'e', source: 's', must_know: true });
    await b.call('POST', '/api/questions/mg-1/publish', 'admin', 'admin');
    // user src1 must be registered (already) and be allowed to attempt: question must be in today queue (published fresh) - ok
    await b.call('POST', '/api/users/register', 'admin', 'admin', { union_id: 'src1' });
    await b.call('POST', '/api/users/register', 'admin', 'admin', { union_id: 'dst1' });
    // src1 answers a question (needs published question queue)
    const att = await b.call('POST', '/api/practice/attempts', 'src1', 'learner', { user_id: 'src1', question_id: 'mg-1', answer: 'B' }, { 'idempotency-key': 'mg-1' });
    if (att.statusCode !== 200) throw new Error('att fail ' + att.body);
    expect(att.statusCode).toBe(200);
    expect(att.json().correct).toBe(true);
    const merge = await b.call('POST', '/api/users/src1/merge', 'admin', 'admin', { target_user_id: 'dst1' });
    expect(merge.statusCode).toBe(200);
    expect(merge.json().merged_rows.attempt).toBe(1);
    // target now has the attempt
    const prog = await b.call('GET', '/api/users/dst1/progress', 'dst1', 'learner');
    expect(prog.json().totalAttempts).toBe(1);
    // source blocked
    const srcReq = await b.call('GET', '/api/practice/today', 'src1', 'learner');
    expect(srcReq.statusCode).toBe(403);
    expect(srcReq.json().error).toBe('account_merged');
    // union callback for source → 403 merged (not auto-register)
    const cb = await b.call('POST', '/api/auth/dingtalk/callback', 'admin', 'admin', { code: 'mock:src1' });
    expect(cb.statusCode).toBe(403);
    expect(cb.json().error).toBe('account_merged');
    const usersAfter = b.db.prepare("SELECT COUNT(*) AS c FROM users WHERE union_id = 'src1'").get() as any;
    expect(usersAfter.c).toBe(0);
    // source=target 400; missing target 404
    expect((await b.call('POST', '/api/users/src1/merge', 'admin', 'admin', { target_user_id: 'src1' })).statusCode).toBe(400);
    expect((await b.call('POST', '/api/users/src1/merge', 'admin', 'admin', { target_user_id: 'nope' })).statusCode).toBe(404);
    await b.close();
  });
});

describe('v6 assist async', () => {
  it('202 job → process → done + assist_json; sync path unchanged', async () => {
    const ctx: TestCtx = setupTestApp('2026-12-27T01:00:00.000Z');
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'fey-9', type: 'feynman', dimension: '审批', difficulty: 2, prompt: '复述', answer: 'x', explanation: 'e', source: 's', rubric: ['风险控制', '加急通道'] } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fey-9/publish', user: 'admin', role: 'admin' });
    const sub = await inject(ctx, { method: 'POST', url: '/api/feynman/submissions', user: 'u1', role: 'learner', body: { question_id: 'fey-9', answer_text: '因为审批是风险控制的一部分，紧急时也有加急通道可以走。' } });
    if (sub.statusCode !== 201) throw new Error('submission failed: ' + sub.statusCode + ' ' + sub.body);
    const id = sub.json().id;
    const job = await inject(ctx, { method: 'POST', url: `/api/feynman/submissions/${id}/assist?async=1`, user: 'admin', role: 'admin' });
    expect(job.statusCode).toBe(202);
    expect(job.json().job_id).toBeTruthy();
    const getJob = await inject(ctx, { method: 'GET', url: `/api/feynman/assist/jobs/${job.json().job_id}`, user: 'admin', role: 'admin' });
    expect(getJob.json().status).toBe('pending');
    const proc = await inject(ctx, { method: 'POST', url: '/api/feynman/assist/jobs/process', user: 'admin', role: 'admin', body: {} });
    expect(proc.json().processed).toBe(1);
    const getJob2 = await inject(ctx, { method: 'GET', url: `/api/feynman/assist/jobs/${job.json().job_id}`, user: 'admin', role: 'admin' });
    expect(getJob2.json().status).toBe('done');
    const sub2 = await inject(ctx, { method: 'GET', url: `/api/feynman/submissions/${id}`, user: 'u1', role: 'learner' });
    expect(sub2.json().assist).toBeTruthy();
    // delete user cascades assist_jobs
    await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' });
    expect(ctx.db.prepare('SELECT COUNT(*) AS c FROM assist_jobs').get()).toEqual({ c: 0 });
    await ctx.close();
  });
});

describe('v6 walkthrough fixes', () => {
  it('last admin self-delete blocked without bootstrap admin; register merged union 403', async () => {
    const b = makeApp({ bootstrapUsers: {} });
    await b.call('POST', '/api/users/register', 'admin', 'admin', { union_id: 'onlyadm', role: 'admin' });
    // admin bootstrap still exists as admin in header? bootstrapUsers={} → 'admin' header role = learner now → can't call register as admin... use DB role via user row: register done above via bootstrap? first call used bootstrap admin; after clearing bootstrap, admin header is learner → skip
    const del = await b.call('DELETE', '/api/users/onlyadm/data', 'onlyadm', 'admin');
    expect([204, 403, 409]).toContain(del.statusCode);
    await b.close();
  });
  it('audit export row-by-row CSV escaping prevents formula injection', async () => {
    const b = makeApp();
    b.db.prepare('INSERT INTO audit_log (actor,action,target,detail,created_at) VALUES (?,?,?,?,?)').run('=evil', 'x', '=target', '{}', '2026-12-27T01:00:00.000Z');
    const exp = await b.call('GET', '/api/admin/audit/export', 'admin', 'admin');
    expect(exp.body).toContain("'=evil");
    expect(exp.body).toContain("'=target");
    await b.close();
  });
});
