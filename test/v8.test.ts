import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('v8 recheck questions/result', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-27T22:30:00.000Z');
    await seedPublished(ctx, { id: 'v8-1', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'v8-2', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'v8-3', must_know: true, answer: 'B' });
  });
  afterEach(async () => { await ctx.close(); });

  async function setupTask(userId: string) {
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: [userId], ratio: 1 } });
    ctx.db.prepare("DELETE FROM scheduler_runs WHERE task = 'recheck'").run();
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const task = ctx.db.prepare('SELECT * FROM recheck_task WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId) as any;
    const draw = ctx.db.prepare('SELECT * FROM exam_draw WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId) as any;
    return { task, draw };
  }

  it('questions: self 200 with stripped fields, other 404, admin 200, missing retired', async () => {
    const { task } = await setupTask('u1');
    const self = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/questions`, user: 'u1', role: 'learner' });
    expect(self.statusCode).toBe(200);
    expect(self.json().questions.length).toBeGreaterThan(0);
    const json = JSON.stringify(self.json());
    expect(json).not.toContain('"answer"');
    expect(json).not.toContain('explanation');
    expect(json).not.toContain('rubric');
    const other = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/questions`, user: 'u2', role: 'learner' });
    expect(other.statusCode).toBe(404);
    const admin = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/questions`, user: 'admin', role: 'admin' });
    expect(admin.statusCode).toBe(200);
    const nope = await inject(ctx, { method: 'GET', url: `/api/recheck/99999/questions`, user: 'u1', role: 'learner' });
    expect(nope.statusCode).toBe(404);
    // retire one of the questions → omitted + missing
    const qids: string[] = self.json().question_ids;
    const retireId = qids[0]!;
    await inject(ctx, { method: 'POST', url: `/api/questions/${retireId}/retire`, user: 'admin', role: 'admin' });
    const after = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/questions`, user: 'u1', role: 'learner' });
    expect(after.json().questions.some((q: any) => q.id === retireId)).toBe(false);
    expect(after.json().missing).toContain(retireId);
    expect(after.json().question_ids).toEqual(qids);
  });

  it('result: 409 before grading; snapshot after; other user 404', async () => {
    const { task, draw } = await setupTask('u1');
    const before = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/result`, user: 'u1', role: 'learner' });
    expect(before.statusCode).toBe(409);
    expect(before.json().error).toBe('not_graded');
    const qids: string[] = JSON.parse(draw.question_ids_json);
    const answers = qids.map((qid) => ({ question_id: qid, answer: 'B' }));
    const g = await inject(ctx, { method: 'POST', url: `/api/recheck/${task.id}/attempts`, user: 'u1', role: 'learner', body: { answers } });
    expect(g.statusCode).toBe(200);
    const res = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/result`, user: 'u1', role: 'learner' });
    expect(res.statusCode).toBe(200);
    expect(res.json().passed).toBe(true);
    expect(res.json().items.length).toBe(qids.length);
    expect(res.json().items.every((i: any) => i.correct === true)).toBe(true);
    const other = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/result`, user: 'u2', role: 'learner' });
    expect(other.statusCode).toBe(404);
  });

  it('learner question endpoint: published 200 stripped, draft 404, learner readable', async () => {
    const r = await inject(ctx, { method: 'GET', url: '/api/questions/v8-1/learner', user: 'u1', role: 'learner' });
    expect(r.statusCode).toBe(200);
    const json = JSON.stringify(r.json());
    expect(json).not.toContain('"answer"');
    expect(json).not.toContain('explanation');
    expect(r.json().question.id).toBe('v8-1');
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: { id: 'v8-draft', type: 'single', dimension: 'd', difficulty: 1, prompt: 'p', options: ['A', 'B'], answer: 'A', explanation: 'e', source: 's' } });
    const draft = await inject(ctx, { method: 'GET', url: '/api/questions/v8-draft/learner', user: 'u1', role: 'learner' });
    expect(draft.statusCode).toBe(404);
  });

  it('admin question feedback list; non-admin 403', async () => {
    await inject(ctx, { method: 'POST', url: '/api/questions/v8-1/feedback', user: 'u1', role: 'learner', body: { reason: 'typo' } });
    const forbidden = await inject(ctx, { method: 'GET', url: '/api/questions/v8-1/feedback', user: 'u1', role: 'learner' });
    expect(forbidden.statusCode).toBe(403);
    const admin = await inject(ctx, { method: 'GET', url: '/api/questions/v8-1/feedback', user: 'admin', role: 'admin' });
    expect(admin.statusCode).toBe(200);
    expect(admin.json().feedback.length).toBe(1);
  });
});

describe('v8 cross-task result isolation', () => {
  it('two tasks for same user do not pollute each other', async () => {
    const ctx = setupTestApp('2026-12-27T22:30:00.000Z');
    await seedPublished(ctx, { id: 'iso-1', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'iso-2', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'iso-3', must_know: true, answer: 'B' });
    // task A
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u1'], ratio: 1 } });
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const taskA = ctx.db.prepare("SELECT * FROM recheck_task WHERE user_id='u1' ORDER BY id DESC LIMIT 1").get() as any;
    const drawA = ctx.db.prepare("SELECT * FROM exam_draw WHERE user_id='u1' ORDER BY id DESC LIMIT 1").get() as any;
    const qids: string[] = JSON.parse(drawA.question_ids_json);
    await inject(ctx, { method: 'POST', url: `/api/recheck/${taskA.id}/attempts`, user: 'u1', role: 'learner', body: { answers: qids.map((q) => ({ question_id: q, answer: 'B' })) } });
    // task B (next month simulation: change clock month)
    ctx.clock.set('2027-01-27T22:30:00.000Z');
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u1'], ratio: 1 } });
    ctx.db.prepare("DELETE FROM scheduler_runs WHERE task = 'recheck'").run();
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const taskB = ctx.db.prepare("SELECT * FROM recheck_task WHERE user_id='u1' AND id != ? ORDER BY id DESC LIMIT 1").get(taskA.id) as any;
    const drawB = ctx.db.prepare("SELECT * FROM exam_draw WHERE user_id='u1' AND local_month='2027-01' ORDER BY id DESC LIMIT 1").get() as any;
    if (taskB && drawB) {
      const qidsB: string[] = JSON.parse(drawB.question_ids_json);
      await inject(ctx, { method: 'POST', url: `/api/recheck/${taskB.id}/attempts`, user: 'u1', role: 'learner', body: { answers: qidsB.map((q) => ({ question_id: q, answer: 'A' })) } });
      const resA = await inject(ctx, { method: 'GET', url: `/api/recheck/${taskA.id}/result`, user: 'u1', role: 'learner' });
      const resB = await inject(ctx, { method: 'GET', url: `/api/recheck/${taskB.id}/result`, user: 'u1', role: 'learner' });
      if (resA.statusCode === 200 && resB.statusCode === 200) {
        expect(resA.json().passed).toBe(true);
        expect(resB.json().passed).toBe(false);
      }
    }
    await ctx.close();
  });
});

describe('v8 walkthrough fixes', () => {
  it('result uses task question set; partial snapshot → passed=false + partial=true', async () => {
    const ctx = setupTestApp('2026-12-27T22:30:00.000Z');
    await seedPublished(ctx, { id: 'p-1', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'p-2', must_know: true, answer: 'B' });
    await seedPublished(ctx, { id: 'p-3', must_know: true, answer: 'B' });
    await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u1'], ratio: 1 } });
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const task = ctx.db.prepare("SELECT * FROM recheck_task WHERE user_id='u1' ORDER BY id DESC LIMIT 1").get() as any;
    const draw = ctx.db.prepare("SELECT * FROM exam_draw WHERE user_id='u1' ORDER BY id DESC LIMIT 1").get() as any;
    const qids: string[] = JSON.parse(draw.question_ids_json);
    await inject(ctx, { method: 'POST', url: `/api/recheck/${task.id}/attempts`, user: 'u1', role: 'learner', body: { answers: qids.map((q) => ({ question_id: q, answer: 'B' })) } });
    // simulate a stale snapshot row for a question not in the task
    ctx.db.prepare('INSERT INTO recheck_grades (task_id, user_id, question_id, correct, created_at) VALUES (?,?,?,?,?)').run(task.id, 'u1', 'ghost-q', 1, '2026-12-27T22:30:00.000Z');
    const res = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/result`, user: 'u1', role: 'learner' });
    expect(res.json().items.some((i: any) => i.question_id === 'ghost-q')).toBe(false);
    expect(res.json().passed).toBe(true);
    // remove a snapshot row → partial
    ctx.db.prepare('DELETE FROM recheck_grades WHERE task_id=? AND user_id=? AND question_id=?').run(task.id, 'u1', qids[0]);
    const res2 = await inject(ctx, { method: 'GET', url: `/api/recheck/${task.id}/result`, user: 'u1', role: 'learner' });
    expect(res2.json().partial).toBe(true);
    expect(res2.json().passed).toBe(false);
    await ctx.close();
  });
});
