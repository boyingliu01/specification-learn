import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('question feedback (v4)', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'fb-1', must_know: true });
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'draft-1', type: 'single', dimension: 'x', difficulty: 1, prompt: 'p', options: ['A', 'B'], answer: 'A', explanation: 'e', source: 's' } });
  });
  afterEach(async () => { await ctx.close(); });

  it('submits feedback on published question; rejects draft/unpublished; validates reason/comment', async () => {
    const ok = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'ambiguous', comment: '选项 B/C 有歧义' } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().status).toBe('open');
    const draft = await inject(ctx, { method: 'POST', url: '/api/questions/draft-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    expect(draft.statusCode).toBe(404);
    const badReason = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'nope' } });
    expect(badReason.statusCode).toBe(400);
    const longComment = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'other', comment: 'x'.repeat(501) } });
    expect(longComment.statusCode).toBe(400);
  });

  it('user_id in body is ignored (session identity); duplicate open returns same id; 24h limit 3', async () => {
    const a = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo', user_id: 'victim' } });
    expect(a.statusCode).toBe(201);
    const dup = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    expect(dup.statusCode).toBe(201);
    expect(dup.json().id).toBe(a.json().id);
    const row = ctx.db.prepare('SELECT user_id FROM question_feedback WHERE id = ?').get(a.json().id) as { user_id: string };
    expect(row.user_id).toBe('u1');
    // resolve then submit again → up to 3 per 24h
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'dismiss' } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'dismiss' } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'dismiss' } });
    const fourth = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    expect(fourth.statusCode).toBe(429);
  });

  it('queue aggregated by question and admin only', async () => {
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'ambiguous' } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u2', role: 'learner', body: { reason: 'wrong_answer' } });
    expect((await inject(ctx, { method: 'GET', url: '/api/questions/feedback/queue', user: 'u1', role: 'learner' })).statusCode).toBe(403);
    const q = await inject(ctx, { method: 'GET', url: '/api/questions/feedback/queue', user: 'admin', role: 'admin' });
    expect(q.statusCode).toBe(200);
    const item = q.json().queue.find((x: any) => x.question_id === 'fb-1');
    expect(item.open_count).toBe(2);
    expect(item.reasons).toEqual({ ambiguous: 1, wrong_answer: 1 });
    expect(item.feedback[0].resolved_by).toBeNull();
  });

  it('resolve retire/revise/dismiss semantics, order and audit', async () => {
    expect((await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'u1', role: 'learner', body: { action: 'dismiss' } })).statusCode).toBe(403);
    // no open feedback → 404
    expect((await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'dismiss' } })).statusCode).toBe(404);
    expect((await inject(ctx, { method: 'POST', url: '/api/questions/nope/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'dismiss' } })).statusCode).toBe(404);
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'ambiguous' } });
    const badAction = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'bogus' } });
    expect(badAction.statusCode).toBe(400);
    const retire = await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'retire', note: '题目有歧义，下架修订' } });
    expect(retire.statusCode).toBe(200);
    const q = await inject(ctx, { method: 'GET', url: '/api/questions/fb-1', user: 'admin', role: 'admin' });
    expect(q.json().question.status).toBe('retired');
    const row = ctx.db.prepare('SELECT * FROM question_feedback WHERE question_id = ?').all('fb-1') as any[];
    expect(row[0].status).toBe('resolved');
    expect(row[0].resolution).toBe('retire');
    expect(row[0].resolution_note).toContain('歧义');
    // repeat → 404 (no open feedback)
    expect((await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'retire' } })).statusCode).toBe(404);
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=question.feedback.resolve', user: 'admin', role: 'admin' });
    expect(audit.json().entries.length).toBeGreaterThan(0);
    // dismiss on another question keeps question status
    await seedPublished(ctx, { id: 'fb-2' });
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-2/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    const dismiss = await inject(ctx, { method: 'POST', url: '/api/questions/fb-2/feedback/resolve', user: 'admin', role: 'admin', body: { action: 'dismiss' } });
    expect(dismiss.statusCode).toBe(200);
    const q2 = await inject(ctx, { method: 'GET', url: '/api/questions/fb-2', user: 'admin', role: 'admin' });
    expect(q2.json().question.status).toBe('published');
  });

  it('privacy: feedback deleted on user delete and on draft hard delete', async () => {
    await inject(ctx, { method: 'POST', url: '/api/questions/fb-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo', comment: '含 u1 信息' } });
    await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' });
    const rows = ctx.db.prepare('SELECT * FROM question_feedback').all();
    expect(JSON.stringify(rows)).not.toContain('u1');
    // draft hard delete removes its feedback rows
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'draft-2', type: 'single', dimension: 'x', difficulty: 1, prompt: 'p', options: ['A', 'B'], answer: 'A', explanation: 'e', source: 's' } });
    ctx.db.prepare("INSERT INTO question_feedback (question_id, user_id, reason, status, created_at) VALUES ('draft-2','u9','typo','open','t')").run();
    const del = await inject(ctx, { method: 'DELETE', url: '/api/questions/draft-2', user: 'admin', role: 'admin' });
    expect(del.statusCode).toBe(204);
    expect(ctx.db.prepare("SELECT COUNT(*) AS c FROM question_feedback WHERE question_id = 'draft-2'").get()).toEqual({ c: 0 });
  });

  it('seed imports 7 Java must-know drafts idempotently; admin only', async () => {
    const forbidden = await inject(ctx, { method: 'POST', url: '/api/questions/seed', user: 'u1', role: 'learner' });
    expect(forbidden.statusCode).toBe(403);
    const s1 = await inject(ctx, { method: 'POST', url: '/api/questions/seed', user: 'admin', role: 'admin' });
    expect(s1.statusCode).toBe(200);
    expect(s1.json().imported + s1.json().skipped).toBe(7);
    const s2 = await inject(ctx, { method: 'POST', url: '/api/questions/seed', user: 'admin', role: 'admin' });
    expect(s2.json().imported).toBe(0);
    expect(s2.json().skipped).toBe(7);
    const list = await inject(ctx, { method: 'GET', url: '/api/questions?status=draft', user: 'admin', role: 'admin' });
    expect(list.json().questions.every((q: any) => q.status === 'draft')).toBe(true);
    const seeded = list.json().questions.filter((q: any) => String(q.id).startsWith('java-'));
    expect(seeded).toHaveLength(7);
    expect(seeded.every((q: any) => q.mustKnow === true)).toBe(true);
    expect(seeded.every((q: any) => q.dimension === 'Java编码规范')).toBe(true);
  });

  it('audit action filter and limit validation', async () => {
    const bad = await inject(ctx, { method: 'GET', url: '/api/admin/audit?limit=abc', user: 'admin', role: 'admin' });
    expect(bad.statusCode).toBe(400);
    const bad2 = await inject(ctx, { method: 'GET', url: '/api/admin/audit?limit=0', user: 'admin', role: 'admin' });
    expect(bad2.statusCode).toBe(400);
    const r = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=question.create', user: 'admin', role: 'admin' });
    expect(r.statusCode).toBe(200);
    expect(r.json().entries.every((e: any) => e.action === 'question.create')).toBe(true);
  });
});

describe('walkthrough fixes (v4)', () => {
  it('audit action filter applied in SQL before limit; limit validation', async () => {
    const ctx = setupTestApp();
    // create many audit entries then filter
    for (let i = 0; i < 5; i += 1) {
      await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: `a-${i}`, type: 'single', dimension: 'x', difficulty: 1, prompt: 'p', answer: 'A', explanation: 'e', source: 's' } });
    }
    const r = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=question.create&limit=2', user: 'admin', role: 'admin' });
    expect(r.json().entries.length).toBe(2);
    expect(r.json().entries.every((e: any) => e.action === 'question.create')).toBe(true);
    await ctx.close();
  });

  it('feedback queue supports limit/offset and total', async () => {
    const ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'fq-1' });
    await inject(ctx, { method: 'POST', url: '/api/questions/fq-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fq-1/feedback', user: 'u2', role: 'learner', body: { reason: 'other' } });
    const r = await inject(ctx, { method: 'GET', url: '/api/questions/feedback/queue?limit=1&offset=0', user: 'admin', role: 'admin' });
    expect(r.statusCode).toBe(200);
    expect(r.json().queue[0].feedback.length).toBeLessThanOrEqual(1);
    expect(r.json().total).toBe(2);
    const bad = await inject(ctx, { method: 'GET', url: '/api/questions/feedback/queue?limit=9999', user: 'admin', role: 'admin' });
    expect(bad.statusCode).toBe(400);
    await ctx.close();
  });
});
