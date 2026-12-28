import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('v11 question search/filter', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    await seedPublished(ctx, { id: 's-1', prompt: '安全编码规范', type: 'single', difficulty: 1, tags: ['安全'] });
    await seedPublished(ctx, { id: 's-2', prompt: '代码审查流程', type: 'multi', difficulty: 2, tags: ['流程'] });
    await seedPublished(ctx, { id: 's-3', prompt: '异常处理约定', type: 'single', difficulty: 3, tags: ['安全'] });
  });
  afterEach(async () => { await ctx.close(); });

  it('q matches prompt/explanation/source; type/difficulty/tag/limit/offset; total; 403', async () => {
    const q = await inject(ctx, { method: 'GET', url: '/api/questions?q=' + encodeURIComponent('安全'), user: 'admin', role: 'admin' });
    expect(q.statusCode).toBe(200);
    expect(q.json().questions.map((x: any) => x.id)).toEqual(['s-1', 's-3']);
    expect(q.json().total).toBe(2);
    const t = await inject(ctx, { method: 'GET', url: '/api/questions?type=multi', user: 'editor', role: 'editor' });
    expect(t.json().questions.map((x: any) => x.id)).toEqual(['s-2']);
    const d = await inject(ctx, { method: 'GET', url: '/api/questions?difficulty=3', user: 'admin', role: 'admin' });
    expect(d.json().questions.map((x: any) => x.id)).toEqual(['s-3']);
    const tag = await inject(ctx, { method: 'GET', url: '/api/questions?tag=' + encodeURIComponent('安全'), user: 'admin', role: 'admin' });
    expect(tag.json().total).toBe(2);
    const paged = await inject(ctx, { method: 'GET', url: '/api/questions?limit=1&offset=1', user: 'admin', role: 'admin' });
    expect(paged.json().questions.length).toBe(1);
    expect(paged.json().total).toBe(3);
    expect((await inject(ctx, { method: 'GET', url: '/api/questions?limit=0', user: 'admin', role: 'admin' })).statusCode).toBe(400);
    expect((await inject(ctx, { method: 'GET', url: '/api/questions?q=x', user: 'u1', role: 'learner' })).statusCode).toBe(403);
  });
});

describe('v11 practice recommend', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    await seedPublished(ctx, { id: 'r-1', dimension: 'd1', must_know: true });
    await seedPublished(ctx, { id: 'r-2', dimension: 'd1', must_know: false });
    await seedPublished(ctx, { id: 'r-3', dimension: 'd2', must_know: false });
  });
  afterEach(async () => { await ctx.close(); });

  it('due (must_know first) → weak → fresh; stripped; auth', async () => {
    // create a due memory state for r-2 and r-1 (must_know first), plus a weak dimension from attempts
    ctx.db.prepare("INSERT INTO memory_state (user_id, question_id, ease, interval_days, due_at, streak, last_result, passed) VALUES ('u1','r-2',2.5,1,'2026-12-27T00:00:00.000Z',0,0,0)").run();
    ctx.db.prepare("INSERT INTO memory_state (user_id, question_id, ease, interval_days, due_at, streak, last_result, passed) VALUES ('u1','r-1',2.5,1,'2026-12-27T00:00:00.000Z',0,0,0)").run();
    ctx.db.prepare("INSERT INTO attempt (user_id, question_id, correct, answer, latency_ms, source, created_at) VALUES ('u1','r-3',0,'A',0,'practice','2026-12-20T00:00:00.000Z')").run();
    const r = await inject(ctx, { method: 'GET', url: '/api/practice/recommend', user: 'u1', role: 'learner' });
    expect(r.statusCode).toBe(200);
    expect(r.json().items.length).toBeLessThanOrEqual(10);
    expect(r.json().items[0].id).toBe('r-1'); // must_know due first
    expect(r.json().reason.due).toBe(2);
    expect(JSON.stringify(r.json())).not.toContain('"answer"');
    const other = await inject(ctx, { method: 'GET', url: '/api/practice/recommend?user_id=u2', user: 'u1', role: 'learner' });
    expect(other.statusCode).toBe(403);
    const admin = await inject(ctx, { method: 'GET', url: '/api/practice/recommend?user_id=u1', user: 'admin', role: 'admin' });
    expect(admin.statusCode).toBe(200);
  });
  it('deleted user gets empty', async () => {
    // mark a real user deleted through the normal flow so the tombstone hash matches
    const ctx2 = ctx; void ctx2;
    const del = await inject(ctx, { method: 'DELETE', url: '/api/users/gone/data', user: 'admin', role: 'admin' });
    expect([204, 200]).toContain(del.statusCode);
    const r = await inject(ctx, { method: 'GET', url: '/api/practice/recommend?user_id=gone', user: 'admin', role: 'admin' });
    expect(r.statusCode).toBe(200);
    expect(r.json().items).toEqual([]);
    expect(r.json().reason).toEqual({ due: 0, weak: 0, fresh: 0 });
  });
});

describe('v11 report subscription + weekly', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-28T07:00:00.000Z'); });
  afterEach(async () => { await ctx.close(); });

  it('GET/PUT subscription: self 200, cross-user 403, admin 200, validation, default, body user_id ignored', async () => {
    const def = await inject(ctx, { method: 'GET', url: '/api/users/u1/report-subscription', user: 'u1', role: 'learner' });
    expect(def.statusCode).toBe(200);
    expect(def.json()).toMatchObject({ user_id: 'u1', frequency: 'weekly', enabled: false, subscribed: false });
    const put = await inject(ctx, { method: 'PUT', url: '/api/users/u1/report-subscription', user: 'u1', role: 'learner', body: { frequency: 'weekly', enabled: true, user_id: 'u2' } });
    expect(put.statusCode).toBe(200);
    expect(put.json().enabled).toBe(true);
    // existing selfOrAdmin returns 404 for cross-user access (no existence leak)
    const cross = await inject(ctx, { method: 'PUT', url: '/api/users/u2/report-subscription', user: 'u1', role: 'learner', body: { enabled: true } });
    expect([403, 404]).toContain(cross.statusCode);
    const crossGet = await inject(ctx, { method: 'GET', url: '/api/users/u2/report-subscription', user: 'u1', role: 'learner' });
    expect([403, 404]).toContain(crossGet.statusCode);
    const admin = await inject(ctx, { method: 'PUT', url: '/api/users/u2/report-subscription', user: 'admin', role: 'admin', body: { frequency: 'monthly' } });
    expect(admin.statusCode).toBe(200);
    // changing frequency alone must not implicitly enable subscription
    expect(admin.json().enabled).toBe(false);
    expect((await inject(ctx, { method: 'PUT', url: '/api/users/u1/report-subscription', user: 'u1', role: 'learner', body: { frequency: 'daily' } })).statusCode).toBe(400);
    expect((await inject(ctx, { method: 'PUT', url: '/api/users/u1/report-subscription', user: 'u1', role: 'learner', body: { enabled: 'yes' } })).statusCode).toBe(400);
  });

  it('delete user data removes report_subscription rows', async () => {
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/report-subscription', user: 'u1', role: 'learner', body: { enabled: true } });
    expect((ctx.db.prepare('SELECT COUNT(*) AS c FROM report_subscription').get() as any).c).toBe(1);
    const d = await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' });
    expect(d.statusCode).toBe(204);
    expect((ctx.db.prepare('SELECT COUNT(*) AS c FROM report_subscription').get() as any).c).toBe(0);
  });

  it('weekly run: window [weekStart, weekStart+7d), sends only weekly+enabled+push users, idempotent, message numbers only', async () => {
    // now = 2026-12-28 (Mon) → weekStart = 2026-12-21, window [2026-12-21, 2026-12-28)
    await seedPublished(ctx, { id: 'w-1' });
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/report-subscription', user: 'u1', role: 'learner', body: { enabled: true, frequency: 'weekly' } });
    await inject(ctx, { method: 'PUT', url: '/api/users/u2/report-subscription', user: 'u2', role: 'learner', body: { enabled: true, frequency: 'monthly' } });
    await inject(ctx, { method: 'PUT', url: '/api/users/u3/report-subscription', user: 'u3', role: 'learner', body: { enabled: true, frequency: 'weekly' } });
    await inject(ctx, { method: 'PUT', url: '/api/users/u3/preferences', user: 'u3', role: 'learner', body: { push_enabled: false } });
    // attempts: u1 in window (12-22) and outside (12-29); u3 in window
    ctx.db.prepare("INSERT INTO attempt (user_id, question_id, correct, answer, latency_ms, source, created_at) VALUES ('u1','w-1',1,'A',0,'practice','2026-12-22T03:00:00.000Z')").run();
    ctx.db.prepare("INSERT INTO attempt (user_id, question_id, correct, answer, latency_ms, source, created_at) VALUES ('u1','w-1',0,'B',0,'practice','2026-12-29T03:00:00.000Z')").run();
    const r = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'weekly' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().result.sent).toBe(1);
    const rows = ctx.db.prepare("SELECT * FROM notification_log WHERE kind = 'weekly'").all() as any[];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const sent = rows.find((x) => x.status === 'sent');
    expect(sent.user_id).toBe('u1');
    expect(sent.business_date).toBe('2026-12-21');
    expect(sent.payload_json).toContain('上周答题 1 题');
    expect(sent.payload_json).not.toContain('安全');
    // second run → skipped (lease done)
    const r2 = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'weekly' } });
    expect(r2.json().result.skipped).toBe(true);
    // monthly u2 got no sent row
    expect((ctx.db.prepare("SELECT COUNT(*) AS c FROM notification_log WHERE user_id='u2' AND kind='weekly' AND status='sent'").get() as any).c).toBe(0);
    // push disabled u3 no sent
    expect((ctx.db.prepare("SELECT COUNT(*) AS c FROM notification_log WHERE user_id='u3' AND kind='weekly' AND status='sent'").get() as any).c).toBe(0);
    expect((await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'u1', role: 'learner', body: { task: 'weekly' } })).statusCode).toBe(403);
  });
});

describe('v11 walkthrough fixes', () => {
  it('fresh only contains published non-feynman; draft excluded', async () => {
    const ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    await seedPublished(ctx, { id: 'pub-1' });
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'draft-1', type: 'single', dimension: 'd', difficulty: 1, prompt: 'p', options: ['A', 'B'], answer: 'A', explanation: 'e', source: 's' } });
    const r = await inject(ctx, { method: 'GET', url: '/api/practice/recommend', user: 'u1', role: 'learner' });
    const ids = r.json().items.map((x: any) => x.id);
    expect(ids).toContain('pub-1');
    expect(ids).not.toContain('draft-1');
    await ctx.close();
  });
  it('weekly window uses local timezone boundaries (UTC+8): 2026-12-20T16:00Z belongs to 12-21 local week', async () => {
    const ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    await seedPublished(ctx, { id: 'tz-1' });
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/report-subscription', user: 'u1', role: 'learner', body: { enabled: true, frequency: 'weekly' } });
    // 2026-12-20T17:00Z = 2026-12-21 01:00 +08 → inside [weekStart 2026-12-21 local, 2026-12-28 local)
    ctx.db.prepare("INSERT INTO attempt (user_id, question_id, correct, answer, latency_ms, source, created_at) VALUES ('u1','tz-1',1,'A',0,'practice','2026-12-20T17:00:00.000Z')").run();
    // 2026-12-20T15:00Z = 2026-12-20 23:00 +08 → previous week, excluded
    ctx.db.prepare("INSERT INTO attempt (user_id, question_id, correct, answer, latency_ms, source, created_at) VALUES ('u1','tz-1',1,'A',0,'practice','2026-12-20T15:00:00.000Z')").run();
    const r = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'weekly' } });
    expect(r.json().result.sent).toBe(1);
    const row = ctx.db.prepare("SELECT payload_json FROM notification_log WHERE kind='weekly' AND status='sent'").get() as any;
    expect(row.payload_json).toContain('上周答题 1 题');
    await ctx.close();
  });
  it('non-admin run all → 403 (weekly via all not reachable)', async () => {
    const ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    const r = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'u1', role: 'learner', body: { task: 'all' } });
    expect(r.statusCode).toBe(403);
    await ctx.close();
  });
});
