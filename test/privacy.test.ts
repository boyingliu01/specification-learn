import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('privacy and deletion cascade (v2)', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'mq-1', must_know: true });
  });
  afterEach(async () => { await ctx.close(); });

  it('DELETE removes all v2 user tables and tombstones by HMAC', async () => {
    // create data across tables
    await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'mq-1', answer: 'A' }, headers: { 'idempotency-key': 'k1' } });
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u1', role: 'learner', body: { push_enabled: true } });
    await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b' } });
    await inject(ctx, { method: 'POST', url: '/api/exams/passes', user: 'admin', role: 'admin', body: { user_id: 'u1', passed_at: '2026-01-01T00:00:00.000Z' } });
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u1'], ratio: 1 } });

    const del = await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' });
    expect(del.statusCode).toBe(204);

    // no plaintext user id remains in any user table (question.reviewed_by exempt)
    for (const table of ['attempt', 'memory_state', 'recheck_task', 'checkin', 'idempotency', 'notification_log', 'feynman_submission', 'user_preference', 'exam_pass', 'exam_draw', 'audit_log', 'recheck_schedule', 'question_feedback']) {
      const rows = ctx.db.prepare(`SELECT * FROM ${table}`).all();
      expect(JSON.stringify(rows), table).not.toContain('"u1"');
    }
    // tombstone exists by hash, no plaintext
    const tomb = ctx.db.prepare('SELECT * FROM user_deleted').all();
    expect(tomb.length).toBe(1);
    expect(JSON.stringify(tomb)).not.toContain('u1');

    // deleted user: queue empty, stats exclude, notifications skipped, repeat DELETE 204
    const today = await inject(ctx, { method: 'GET', url: '/api/practice/today', user: 'u1', role: 'learner' });
    expect(today.json().questions).toEqual([]);
    const stats = await inject(ctx, { method: 'GET', url: '/api/stats/overview', user: 'admin', role: 'admin' });
    expect(stats.json().totalAttempts).toBe(0);
    const send = await inject(ctx, { method: 'POST', url: '/api/notifications/send', user: 'admin', role: 'admin', body: { user_id: 'u1', kind: 'system', title: 't', body: 'b' } });
    expect(send.json().results[0].status).toBe('skipped');
    expect((await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' })).statusCode).toBe(204);
  });

  it('audit detail nested user id is pseudonymized', async () => {
    await inject(ctx, { method: 'POST', url: '/api/recheck', user: 'admin', role: 'admin', body: { user_id: 'u7', question_ids: ['mq-1'] } });
    await inject(ctx, { method: 'DELETE', url: '/api/users/u7/data', user: 'u7', role: 'learner' });
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?limit=100', user: 'admin', role: 'admin' });
    expect(JSON.stringify(audit.json())).not.toContain('"u7"');
  });

  it('restore clears tombstone and admin-only', async () => {
    await inject(ctx, { method: 'DELETE', url: '/api/users/u8/data', user: 'u8', role: 'learner' });
    expect((await inject(ctx, { method: 'POST', url: '/api/users/u8/restore', user: 'u8', role: 'learner' })).statusCode).toBe(403);
    const restore = await inject(ctx, { method: 'POST', url: '/api/users/u8/restore', user: 'admin', role: 'admin' });
    expect(restore.statusCode).toBe(200);
    expect(restore.json().restored).toBe(true);
  });
});
