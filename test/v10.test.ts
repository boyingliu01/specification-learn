import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('v10 lineage and revisions', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    await seedPublished(ctx, { id: 'lin-1', prompt: '原题' });
  });
  afterEach(async () => { await ctx.close(); });

  async function reviseV2() {
    return inject(ctx, { method: 'POST', url: '/api/questions/lin-1/revise', user: 'admin', role: 'admin', body: { patch: { prompt: '修订v2' } } });
  }

  it('lineage: root, -v2, 404, learner 403; revisions?root_id', async () => {
    const v2 = await reviseV2();
    expect(v2.statusCode).toBe(201);
    const root = await inject(ctx, { method: 'GET', url: '/api/questions/lin-1/lineage', user: 'admin', role: 'admin' });
    expect(root.statusCode).toBe(200);
    expect(root.json().root_id).toBe('lin-1');
    expect(root.json().versions.map((v: any) => v.question_id)).toEqual(['lin-1', 'lin-1-v2']);
    const v2line = await inject(ctx, { method: 'GET', url: '/api/questions/lin-1-v2/lineage', user: 'editor', role: 'editor' });
    expect(v2line.statusCode).toBe(200);
    expect(v2line.json().root_id).toBe('lin-1');
    expect((await inject(ctx, { method: 'GET', url: '/api/questions/nope/lineage', user: 'admin', role: 'admin' })).statusCode).toBe(404);
    expect((await inject(ctx, { method: 'GET', url: '/api/questions/lin-1/lineage', user: 'u1', role: 'learner' })).statusCode).toBe(403);
    const revs = await inject(ctx, { method: 'GET', url: '/api/questions/revisions?root_id=lin-1', user: 'admin', role: 'admin' });
    expect(revs.statusCode).toBe(200);
    expect(revs.json().revisions.length).toBe(1);
    expect(revs.json().revisions[0].root_id).toBe('lin-1');
    expect(revs.json().revisions[0].parent_id).toBe('lin-1');
  });

  it('old publish path on revision-backed id → 409 use_publish_revision; editor too', async () => {
    await reviseV2();
    const pub = await inject(ctx, { method: 'POST', url: '/api/questions/lin-1-v2/publish', user: 'admin', role: 'admin' });
    expect(pub.statusCode).toBe(409);
    expect(pub.json().error).toBe('use_publish_revision');
    // editor cannot hit review (admin-only) → 403; admin gets 409 use_publish_revision
    const revEditor = await inject(ctx, { method: 'POST', url: '/api/questions/lin-1-v2/review', user: 'editor', role: 'editor' });
    expect(revEditor.statusCode).toBe(403);
    const revAdmin = await inject(ctx, { method: 'POST', url: '/api/questions/lin-1-v2/review', user: 'admin', role: 'admin' });
    expect(revAdmin.statusCode).toBe(409);
    // the root (not a revision-backed member) can still be retired via the old path
    const rootOld = await inject(ctx, { method: 'POST', url: '/api/questions/lin-1/retire', user: 'admin', role: 'admin' });
    expect(rootOld.statusCode).toBe(200);
  });

  it('publish-revision retires old root and publishes new; non-revision 409; learner 403', async () => {
    await reviseV2();
    const pr = await inject(ctx, { method: 'POST', url: '/api/questions/lin-1-v2/publish-revision', user: 'admin', role: 'admin' });
    expect(pr.statusCode).toBe(200);
    expect(pr.json().published).toBe('lin-1-v2');
    expect(pr.json().retired).toEqual(['lin-1']);
    const oldQ = await inject(ctx, { method: 'GET', url: '/api/questions/lin-1', user: 'admin', role: 'admin' });
    expect(oldQ.json().question.status).toBe('retired');
    const newQ = await inject(ctx, { method: 'GET', url: '/api/questions/lin-1-v2', user: 'admin', role: 'admin' });
    expect(newQ.json().question.status).toBe('published');
    const notRev = await inject(ctx, { method: 'POST', url: '/api/questions/lin-1/publish-revision', user: 'admin', role: 'admin' });
    expect(notRev.statusCode).toBe(409);
    expect(notRev.json().error).toBe('not_a_revision');
    expect((await inject(ctx, { method: 'POST', url: '/api/questions/lin-1-v2/publish-revision', user: 'u1', role: 'learner' })).statusCode).toBe(403);
  });

  it('DELETE question with revisions → 409 has_revisions', async () => {
    await reviseV2();
    // delete revision question (draft) → has revision row with root_id != id → 409
    const d1 = await inject(ctx, { method: 'DELETE', url: '/api/questions/lin-1-v2', user: 'admin', role: 'admin' });
    expect(d1.statusCode).toBe(409);
    expect(d1.json().error).toBe('has_revisions');
    // delete a fresh non-revision draft → 204
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'plain-d', type: 'single', dimension: 'd', difficulty: 1, prompt: 'p', options: ['A', 'B'], answer: 'A', explanation: 'e', source: 's' } });
    const d2 = await inject(ctx, { method: 'DELETE', url: '/api/questions/plain-d', user: 'admin', role: 'admin' });
    expect(d2.statusCode).toBe(204);
  });
});

describe('v10 scheduler cleanup + difficulty', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-28T07:00:00.000Z'); });
  afterEach(async () => { await ctx.close(); });
  it('run cleanup: dry_run true no delete; real run; second run skipped; learner 403', async () => {
    ctx.db.prepare("INSERT INTO notification_log (user_id, channel, kind, business_date, payload_json, status, created_at) VALUES ('u1','log','daily','2025-01-01','{}','sent',?)").run('2025-01-01T00:00:00.000Z');
    const dry = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'cleanup', dry_run: true } });
    expect(dry.statusCode).toBe(200);
    expect(dry.json().dry_run).toBe(true);
    expect(dry.json().deleted.notification_log).toBe(1);
    expect((ctx.db.prepare('SELECT COUNT(*) AS c FROM notification_log').get() as any).c).toBe(1);
    // scheduler run was recorded success → same-day rerun skipped? dry run also marked success; test second real run skipped
    const real = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'cleanup' } });
    expect(real.statusCode).toBe(200);
    expect(real.json().skipped).toBe(false);
    expect(real.json().deleted.notification_log).toBe(1);
    expect((ctx.db.prepare('SELECT COUNT(*) AS c FROM notification_log').get() as any).c).toBe(0);
    // second real run same day → lease already done → skipped
    const second = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'cleanup' } });
    expect(second.json().skipped).toBe(true);
    expect((await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'u1', role: 'learner', body: { task: 'cleanup' } })).statusCode).toBe(403);
  });
  it('difficulty: levels with percent; empty → []', async () => {
    const empty = await inject(ctx, { method: 'GET', url: '/api/stats/difficulty', user: 'admin', role: 'admin' });
    expect(empty.json().levels).toEqual([]);
    await seedPublished(ctx, { id: 'd-1', difficulty: 1 });
    await seedPublished(ctx, { id: 'd-2', difficulty: 1 });
    await seedPublished(ctx, { id: 'd-3', difficulty: 3 });
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/difficulty', user: 'admin', role: 'admin' });
    const l1 = r.json().levels.find((l: any) => l.difficulty === 1);
    expect(l1.questions).toBe(2);
    expect(l1.percent).toBeCloseTo(0.6667, 3);
    expect(r.json().levels.find((l: any) => l.difficulty === 2).questions).toBe(0);
    expect((await inject(ctx, { method: 'GET', url: '/api/stats/difficulty', user: 'u1', role: 'learner' })).statusCode).toBe(403);
  });
  it('config env retention validation (<90 fails)', async () => {
    const { parseBoundedDays } = await import('../src/config.js');
    expect(() => parseBoundedDays('X', '89', 365, 90, 3650)).toThrow();
    expect(parseBoundedDays('X', undefined, 365, 90, 3650)).toBe(365);
  });
});

describe('v10 walkthrough fixes', () => {
  it('publishRevision on missing question → 404 (not 409)', async () => {
    const ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    const r = await inject(ctx, { method: 'POST', url: '/api/questions/nope/publish-revision', user: 'admin', role: 'admin' });
    expect(r.statusCode).toBe(404);
    await ctx.close();
  });
  it('publishRevision audits each retired member', async () => {
    const ctx = setupTestApp('2026-12-28T07:00:00.000Z');
    await seedPublished(ctx, { id: 'aud-1' });
    await inject(ctx, { method: 'POST', url: '/api/questions/aud-1/revise', user: 'admin', role: 'admin', body: { patch: {} } });
    const pr = await inject(ctx, { method: 'POST', url: '/api/questions/aud-1-v2/publish-revision', user: 'admin', role: 'admin' });
    expect(pr.statusCode).toBe(200);
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=question.retire', user: 'admin', role: 'admin' });
    expect(audit.json().entries.length).toBe(1);
    await ctx.close();
  });
});
