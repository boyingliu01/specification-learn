import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('v9 health', () => {
  it('health returns ok/version/time without counts', async () => {
    const ctx = setupTestApp();
    const r = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.ok).toBe(true);
    expect(typeof j.version).toBe('string');
    expect(typeof j.time).toBe('string');
    expect(j.counts).toBeUndefined();
    expect(j.users).toBeUndefined();
    await ctx.close();
  });
});

describe('v9 maintenance cleanup', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-27T22:30:00.000Z'); });
  afterEach(async () => { await ctx.close(); });

  it('dry_run default: no deletion, no audit row; validation', async () => {
    const old = '2020-01-01T00:00:00.000Z';
    ctx.db.prepare("INSERT INTO idempotency (user_id, route, key, body_hash, response_json, in_flight, created_at) VALUES ('u1','r','k','h','{}',0,?)").run(old);
    ctx.db.prepare("INSERT INTO notification_log (user_id, channel, kind, business_date, payload_json, status, created_at) VALUES ('u1','log','daily','2020-01-01','{}','sent',?)").run(old);
    ctx.db.prepare("INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES ('u1','x','t','{}',?)").run('2020-01-01T00:00:00.000Z');
    const learner = await inject(ctx, { method: 'POST', url: '/api/admin/maintenance/cleanup', user: 'u1', role: 'learner', body: {} });
    expect(learner.statusCode).toBe(403);
    const badRet = await inject(ctx, { method: 'POST', url: '/api/admin/maintenance/cleanup', user: 'admin', role: 'admin', body: { retention_days: 3 } });
    expect(badRet.statusCode).toBe(400);
    const badAudit = await inject(ctx, { method: 'POST', url: '/api/admin/maintenance/cleanup', user: 'admin', role: 'admin', body: { audit_retention_days: 100 } });
    expect(badAudit.statusCode).toBe(400);
    const before = (ctx.db.prepare('SELECT COUNT(*) AS c FROM notification_log').get() as any).c;
    const auditBefore = (ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'maintenance.cleanup'").get() as any).c;
    const dry = await inject(ctx, { method: 'POST', url: '/api/admin/maintenance/cleanup', user: 'admin', role: 'admin', body: {} });
    expect(dry.statusCode).toBe(200);
    expect(dry.json().dry_run).toBe(true);
    expect(dry.json().deleted.notification_log).toBe(1);
    expect((ctx.db.prepare('SELECT COUNT(*) AS c FROM notification_log').get() as any).c).toBe(before);
    expect((ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'maintenance.cleanup'").get() as any).c).toBe(auditBefore);
  });

  it('real cleanup deletes old rows, keeps maintenance.cleanup audit, writes audit.purged', async () => {
    ctx.db.prepare("INSERT INTO notification_log (user_id, channel, kind, business_date, payload_json, status, created_at) VALUES ('u1','log','daily','2020-01-01','{}','sent',?)").run('2020-01-01T00:00:00.000Z');
    ctx.db.prepare("INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES ('u1','old.action','t','{}',?)").run('2020-01-01T00:00:00.000Z');
    const r = await inject(ctx, { method: 'POST', url: '/api/admin/maintenance/cleanup', user: 'admin', role: 'admin', body: { dry_run: false } });
    expect(r.statusCode).toBe(200);
    expect(r.json().dry_run).toBe(false);
    expect(r.json().deleted.notification_log).toBe(1);
    expect(r.json().deleted.audit_log).toBeGreaterThanOrEqual(1);
    expect((ctx.db.prepare('SELECT COUNT(*) AS c FROM notification_log').get() as any).c).toBe(0);
    const cleanupAudit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=maintenance.cleanup', user: 'admin', role: 'admin' });
    expect(cleanupAudit.json().entries.length).toBe(1);
    const purged = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=audit.purged', user: 'admin', role: 'admin' });
    expect(purged.json().entries.length).toBe(1);
    // old.action deleted
    expect((ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'old.action'").get() as any).c).toBe(0);
    // stats
    const stats = await inject(ctx, { method: 'GET', url: '/api/admin/maintenance/stats', user: 'admin', role: 'admin' });
    expect(stats.statusCode).toBe(200);
    expect(stats.json().tables).toHaveProperty('attempt');
    expect(stats.json().tables).toHaveProperty('question_revision');
    expect((await inject(ctx, { method: 'GET', url: '/api/admin/maintenance/stats', user: 'u1', role: 'learner' })).statusCode).toBe(403);
  });
});

describe('v9 question revisions', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-27T22:30:00.000Z');
    await seedPublished(ctx, { id: 'rev-1', prompt: '原题干' });
  });
  afterEach(async () => { await ctx.close(); });

  it('PATCH content writes a revision; PATCH status-only does not', async () => {
    const r1 = await inject(ctx, { method: 'PATCH', url: '/api/questions/rev-1', user: 'admin', role: 'admin', body: { status: 'retired' } });
    expect(r1.statusCode).toBe(200);
    // revive to published for content patch test
    await inject(ctx, { method: 'POST', url: '/api/questions/rev-1/publish', user: 'admin', role: 'admin' });
    const r2 = await inject(ctx, { method: 'PATCH', url: '/api/questions/rev-1', user: 'admin', role: 'admin', body: { prompt: '新题干' } });
    expect(r2.statusCode).toBe(200);
    const revs = await inject(ctx, { method: 'GET', url: '/api/questions/rev-1/revisions', user: 'admin', role: 'admin' });
    expect(revs.statusCode).toBe(200);
    expect(revs.json().revisions.length).toBe(1);
    expect(revs.json().revisions[0].version).toBeGreaterThanOrEqual(2);
  });

  it('revise creates draft -vN while original unchanged; twice → -v2 and -v3; non-published 400', async () => {
    const r1 = await inject(ctx, { method: 'POST', url: '/api/questions/rev-1/revise', user: 'admin', role: 'admin', body: { patch: { prompt: '修订题干' } } });
    expect(r1.statusCode).toBe(201);
    expect(r1.json().question.id).toBe('rev-1-v2');
    expect(r1.json().question.status).toBe('draft');
    expect(r1.json().question.prompt).toBe('修订题干');
    const orig = await inject(ctx, { method: 'GET', url: '/api/questions/rev-1', user: 'admin', role: 'admin' });
    expect(orig.json().question.prompt).toBe('原题干');
    const r2 = await inject(ctx, { method: 'POST', url: '/api/questions/rev-1/revise', user: 'admin', role: 'admin', body: { patch: {} } });
    expect(r2.statusCode).toBe(201);
    expect(r2.json().question.id).toBe('rev-1-v3');
    // non-published (draft) revise → 400
    const r3 = await inject(ctx, { method: 'POST', url: '/api/questions/rev-1-v2/revise', user: 'admin', role: 'admin', body: { patch: {} } });
    expect(r3.statusCode).toBe(400);
    // learner forbidden
    expect((await inject(ctx, { method: 'POST', url: '/api/questions/rev-1/revise', user: 'u1', role: 'learner', body: { patch: {} } })).statusCode).toBe(403);
    // revisions list for new id
    const revs = await inject(ctx, { method: 'GET', url: '/api/questions/rev-1-v2/revisions', user: 'admin', role: 'admin' });
    expect(revs.json().revisions.length).toBe(1);
  });
});

describe('v9 recheck stats and feynman list', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-27T22:30:00.000Z'); });
  afterEach(async () => { await ctx.close(); });

  it('stats/recheck: month with draws but < k users → suppressed; admin only', async () => {
    ctx.db.prepare("INSERT INTO exam_draw (local_month, user_id, question_ids_json, status, created_at) VALUES ('2026-12','u1','[]','completed','2026-12-01T00:00:00.000Z')").run();
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/recheck?months=1', user: 'admin', role: 'admin' });
    expect(r.statusCode).toBe(200);
    const m = r.json().months[0];
    expect(m.month).toBe('2026-12');
    expect(m.suppressed).toBe(true);
    expect(m.draws).toBeUndefined();
    expect((await inject(ctx, { method: 'GET', url: '/api/stats/recheck', user: 'u1', role: 'learner' })).statusCode).toBe(403);
  });

  it('feynman submissions list: self 200, other 403, admin 200, limit validation', async () => {
    const r = await inject(ctx, { method: 'GET', url: '/api/feynman/submissions', user: 'u1', role: 'learner' });
    expect(r.statusCode).toBe(200);
    expect(r.json().items).toEqual([]);
    expect(r.json().total).toBe(0);
    const other = await inject(ctx, { method: 'GET', url: '/api/feynman/submissions?user_id=u2', user: 'u1', role: 'learner' });
    expect(other.statusCode).toBe(403);
    const admin = await inject(ctx, { method: 'GET', url: '/api/feynman/submissions?user_id=u1', user: 'admin', role: 'admin' });
    expect(admin.statusCode).toBe(200);
    const bad = await inject(ctx, { method: 'GET', url: '/api/feynman/submissions?limit=999', user: 'u1', role: 'learner' });
    expect(bad.statusCode).toBe(400);
  });
});

describe('v9 walkthrough fixes', () => {
  it('back-to-back content PATCHes produce distinct revision versions', async () => {
    const ctx = setupTestApp('2026-12-27T22:30:00.000Z');
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'b2b-1', type: 'single', dimension: 'd', difficulty: 1, prompt: 'orig', options: ['A', 'B'], answer: 'A', explanation: 'e', source: 's' } });
    await inject(ctx, { method: 'PATCH', url: '/api/questions/b2b-1', user: 'admin', role: 'admin', body: { prompt: 'p1' } });
    await inject(ctx, { method: 'PATCH', url: '/api/questions/b2b-1', user: 'admin', role: 'admin', body: { prompt: 'p2' } });
    const revs = await inject(ctx, { method: 'GET', url: '/api/questions/b2b-1/revisions', user: 'admin', role: 'admin' });
    const versions = revs.json().revisions.map((r: any) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions.length).toBe(2);
    await ctx.close();
  });
  it('feynman total is caller-scoped (no global count leak)', async () => {
    const ctx = setupTestApp('2026-12-27T22:30:00.000Z');
    await ctx.db.prepare("INSERT INTO feynman_submission (user_id, question_id, answer_text, business_date, sampled, status, created_at) VALUES ('u2','q','x','2026-12-27',0,'pending','t')").run();
    const r = await inject(ctx, { method: 'GET', url: '/api/feynman/submissions', user: 'u1', role: 'learner' });
    expect(r.json().total).toBe(0);
    await ctx.close();
  });
});
