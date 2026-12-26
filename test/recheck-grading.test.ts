import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, questionFixture, type TestCtx } from './helpers.js';

describe('recheck grading (v5)', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-27T01:00:00.000Z');
    await seedPublished(ctx, { id: 'rc-1', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'rc-2', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'rc-3', must_know: true, answer: 'B' });
  });
  afterEach(async () => { await ctx.close(); });

  it('manual recheck rejects feynman questions', async () => {
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'fey-x', type: 'feynman', dimension: '审批', difficulty: 2, prompt: '复述', answer: 'x', explanation: 'e', source: 's', rubric: ['a'] } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fey-x/publish', user: 'admin', role: 'admin' });
    const r = await inject(ctx, { method: 'POST', url: '/api/recheck', user: 'admin', role: 'admin', body: { user_id: 'u1', question_ids: ['fey-x'] } });
    expect(r.statusCode).toBe(400);
  });

  it('full flow: schedule → runRecheck → attempt → completed + exam_pass; resubmit 409', async () => {
    await inject(ctx, { method: 'POST', url: '/api/exams/passes', user: 'admin', role: 'admin', body: { user_id: 'u1', passed_at: '2026-01-01T00:00:00.000Z' } });
    // avoid existing exam_pass: revoke to test fresh schedule? keep simple: schedule explicit user_ids
    await inject(ctx, { method: 'DELETE', url: '/api/exams/passes/u1', user: 'admin', role: 'admin' });
    const sched = await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u1'], ratio: 1 } });
    expect(sched.json().picked).toEqual(['u1']);
    const run = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    expect(run.statusCode).toBe(200);
    const task = ctx.db.prepare("SELECT * FROM recheck_task WHERE user_id = 'u1' ORDER BY id DESC LIMIT 1").get() as any;
    expect(task).toBeTruthy();
    const taskId = task.id;
    const draw = ctx.db.prepare("SELECT * FROM exam_draw WHERE user_id = 'u1' ORDER BY id DESC LIMIT 1").get() as any;
    expect(draw.status).toBe('pending');
    const answers = JSON.parse(draw.question_ids_json).map((qid: string) => ({ question_id: qid, answer: 'B' }));
    const g = await inject(ctx, { method: 'POST', url: `/api/recheck/${taskId}/attempts`, user: 'u1', role: 'learner', body: { answers } });
    expect(g.statusCode).toBe(200);
    expect(g.json().passed).toBe(true);
    expect(g.json().drawStatus).toBe('completed');
    const pass = ctx.db.prepare("SELECT * FROM exam_pass WHERE user_id = 'u1'").get() as any;
    expect(pass).toBeTruthy();
    const again = await inject(ctx, { method: 'POST', url: `/api/recheck/${taskId}/attempts`, user: 'u1', role: 'learner', body: { answers } });
    expect(again.statusCode).toBe(409);
  });

  it('failed grading marks draw failed and does not write exam_pass', async () => {
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u2'], ratio: 1 } });
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const task = ctx.db.prepare("SELECT * FROM recheck_task WHERE user_id = 'u2' ORDER BY id DESC LIMIT 1").get() as any;
    const draw = ctx.db.prepare("SELECT * FROM exam_draw WHERE user_id = 'u2' ORDER BY id DESC LIMIT 1").get() as any;
    const answers = JSON.parse(draw.question_ids_json).map((qid: string) => ({ question_id: qid, answer: 'A' }));
    const g = await inject(ctx, { method: 'POST', url: `/api/recheck/${task.id}/attempts`, user: 'u2', role: 'learner', body: { answers } });
    expect(g.statusCode).toBe(200);
    expect(g.json().passed).toBe(false);
    expect(g.json().drawStatus).toBe('failed');
    expect(ctx.db.prepare("SELECT * FROM exam_pass WHERE user_id = 'u2'").get()).toBeUndefined();
    expect(ctx.db.prepare("SELECT status FROM exam_draw WHERE user_id = 'u2'").get()).toEqual({ status: 'failed' });
  });

  it('other user cannot grade a task; nonexistent task 404', async () => {
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u3'], ratio: 1 } });
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const task = ctx.db.prepare("SELECT * FROM recheck_task WHERE user_id = 'u3' ORDER BY id DESC LIMIT 1").get() as any;
    const other = await inject(ctx, { method: 'POST', url: `/api/recheck/${task.id}/attempts`, user: 'u4', role: 'learner', body: { answers: [] } });
    expect(other.statusCode).toBe(404);
    const nope = await inject(ctx, { method: 'POST', url: '/api/recheck/99999/attempts', user: 'u4', role: 'learner', body: { answers: [] } });
    expect(nope.statusCode).toBe(404);
  });

  it('judgeable=0 → 409 + draw invalid', async () => {
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'fey-2', type: 'feynman', dimension: '审批', difficulty: 2, prompt: '复述', answer: 'x', explanation: 'e', source: 's', rubric: ['a'] } });
    await inject(ctx, { method: 'POST', url: '/api/questions/fey-2/publish', user: 'admin', role: 'admin' });
    // create draw + task with feynman directly (simulating data path)
    const now = '2026-12-27T01:00:00.000Z';
    ctx.db.prepare('INSERT INTO exam_draw (local_month, user_id, question_ids_json, status, created_at) VALUES (?,?,?,?,?)').run('2026-12', 'u5', JSON.stringify(['fey-2']), 'pending', now);
    const info = ctx.db.prepare('INSERT INTO recheck_task (user_id, scheduled_at, status, question_ids_json, created_at) VALUES (?,?,?,?,?)').run('u5', now, 'pending', JSON.stringify(['fey-2']), now);
    const r = await inject(ctx, { method: 'POST', url: `/api/recheck/${info.lastInsertRowid}/attempts`, user: 'u5', role: 'learner', body: { answers: [] } });
    expect(r.statusCode).toBe(409);
    expect(ctx.db.prepare("SELECT status FROM exam_draw WHERE user_id = 'u5'").get()).toEqual({ status: 'invalid' });
    void questionFixture;
  });
});
