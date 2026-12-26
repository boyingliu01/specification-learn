import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, questionFixture, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

describe('question review/publish/retire (v2)', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp(); });
  afterEach(async () => { await ctx.close(); });

  it('review → publish → retire transitions; pending list; invalid transitions 409', async () => {
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: questionFixture() });
    const pending = await inject(ctx, { method: 'GET', url: '/api/questions/pending', user: 'admin', role: 'admin' });
    expect(pending.json().total).toBe(1);
    const review = await inject(ctx, { method: 'POST', url: '/api/questions/q-001/review', user: 'admin', role: 'admin' });
    expect(review.statusCode).toBe(200);
    expect(review.json().question.status).toBe('review');
    expect(review.json().question.reviewedBy).toBe('admin');
    const publish = await inject(ctx, { method: 'POST', url: '/api/questions/q-001/publish', user: 'admin', role: 'admin' });
    expect(publish.statusCode).toBe(200);
    expect(publish.json().question.status).toBe('published');
    const retire = await inject(ctx, { method: 'POST', url: '/api/questions/q-001/retire', user: 'admin', role: 'admin' });
    expect(retire.statusCode).toBe(200);
    expect(retire.json().question.status).toBe('retired');
    const again = await inject(ctx, { method: 'POST', url: '/api/questions/q-001/publish', user: 'admin', role: 'admin' });
    expect(again.statusCode).toBe(409);
    expect((await inject(ctx, { method: 'POST', url: '/api/questions/q-001/review', user: 'u1', role: 'learner' })).statusCode).toBe(403);
  });

  it('pending list filters draft/review', async () => {
    await seedPublished(ctx, { id: 'p1' });
    const pending = await inject(ctx, { method: 'GET', url: '/api/questions/pending', user: 'admin', role: 'admin' });
    expect(pending.json().total).toBe(0);
  });
});
