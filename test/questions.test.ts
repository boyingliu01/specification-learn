import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, questionFixture, setupTestApp, type TestCtx } from './helpers.js';

describe('questions API', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp(); });
  afterEach(async () => { await ctx.close(); });

  it('creates, lists, gets, updates, deletes a draft', async () => {
    const create = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: questionFixture() });
    expect(create.statusCode).toBe(201);
    const created = create.json();
    expect(created.question.id).toBe('q-001');
    expect(created.question.status).toBe('draft');
    expect(created.question.mustKnow).toBe(true);

    const list = await inject(ctx, { method: 'GET', url: '/api/questions?status=draft', user: 'admin', role: 'admin' });
    expect(list.statusCode).toBe(200);
    expect(list.json().total).toBe(1);

    const get = await inject(ctx, { method: 'GET', url: '/api/questions/q-001', user: 'admin', role: 'admin' });
    expect(get.statusCode).toBe(200);
    expect(get.json().question.prompt).toContain('客户');

    const patch = await inject(ctx, { method: 'PATCH', url: '/api/questions/q-001', user: 'admin', role: 'admin', body: { prompt: '新题面' } });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().question.prompt).toBe('新题面');

    const del = await inject(ctx, { method: 'DELETE', url: '/api/questions/q-001', user: 'admin', role: 'admin' });
    expect(del.statusCode).toBe(204);
    const get2 = await inject(ctx, { method: 'GET', url: '/api/questions/q-001', user: 'admin', role: 'admin' });
    expect(get2.statusCode).toBe(404);
  });

  it('rejects duplicate id, invalid status transitions, published edit', async () => {
    await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: questionFixture() });
    const dup = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: questionFixture() });
    expect(dup.statusCode).toBe(409);
    const bad = await inject(ctx, { method: 'PATCH', url: '/api/questions/q-001', user: 'admin', role: 'admin', body: { status: 'retired' } });
    expect(bad.statusCode).toBe(409);
    await inject(ctx, { method: 'PATCH', url: '/api/questions/q-001', user: 'admin', role: 'admin', body: { status: 'published' } });
    const edit = await inject(ctx, { method: 'PATCH', url: '/api/questions/q-001', user: 'admin', role: 'admin', body: { prompt: '改' } });
    expect(edit.statusCode).toBe(409);
    const del = await inject(ctx, { method: 'DELETE', url: '/api/questions/q-001', user: 'admin', role: 'admin' });
    expect(del.statusCode).toBe(409);
  });

  it('stores source_url and validates it on create and patch', async () => {
    const create = await inject(ctx, {
      method: 'POST', url: '/api/questions', user: 'admin', role: 'admin',
      body: questionFixture({ id: 'q-src', source_url: 'https://example.com/spec#3.2' }),
    });
    expect(create.statusCode).toBe(201);
    expect(create.json().question.sourceUrl).toBe('https://example.com/spec#3.2');

    const patch = await inject(ctx, {
      method: 'PATCH', url: '/api/questions/q-src', user: 'admin', role: 'admin', body: { source_url: 'https://example.com/spec/v2' },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().question.sourceUrl).toBe('https://example.com/spec/v2');

    const bad = await inject(ctx, {
      method: 'POST', url: '/api/questions', user: 'admin', role: 'admin',
      body: questionFixture({ id: 'q-bad-src', source_url: 'javascript:alert(1)' }),
    });
    expect(bad.statusCode).toBe(400);
  });

  it('rejects learner on question endpoints', async () => {
    const r = await inject(ctx, { method: 'GET', url: '/api/questions', user: 'u1', role: 'learner' });
    expect(r.statusCode).toBe(403);
  });

  it('imports only drafts, validates whitelist and batch size', async () => {
    const ok = await inject(ctx, { method: 'POST', url: '/api/questions/import', user: 'admin', role: 'admin', body: [questionFixture()] });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().imported).toBe(1);
    const published = await inject(ctx, { method: 'POST', url: '/api/questions/import', user: 'admin', role: 'admin', body: [{ ...questionFixture({ id: 'q-002' }), status: 'published' }] });
    expect(published.statusCode).toBe(400);
    const unknown = await inject(ctx, { method: 'POST', url: '/api/questions/import', user: 'admin', role: 'admin', body: [{ ...questionFixture({ id: 'q-003' }), evil: true }] });
    expect(unknown.statusCode).toBe(400);
    const many = Array.from({ length: 201 }, (_, i) => questionFixture({ id: `bulk-${i}` }));
    const tooMany = await inject(ctx, { method: 'POST', url: '/api/questions/import', user: 'admin', role: 'admin', body: many });
    expect(tooMany.statusCode).toBe(400);
  });
});
