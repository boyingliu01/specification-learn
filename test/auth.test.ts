import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSignedHeaders } from '../src/auth/auth.js';
import { SECRET, inject, setupTestApp, type TestCtx } from './helpers.js';

describe('auth and gateway signature', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp(); });
  afterEach(async () => { await ctx.close(); });

  it('health is public', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(r.statusCode).toBe(200);
    expect(r.json().ok).toBe(true);
  });

  it('rejects missing identity without signature', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/api/practice/today' });
    expect(r.statusCode).toBe(401);
  });

  it('rejects bad signature and replayed nonce', async () => {
    const h = ctx.headers('u1', 'learner', 'GET', '/api/practice/today');
    const bad = await ctx.app.inject({ method: 'GET', url: '/api/practice/today', headers: { ...h, 'x-gateway-sig': 'v1.0.abc.deadbeef' } });
    expect(bad.statusCode).toBe(401);
    const ok = await ctx.app.inject({ method: 'GET', url: '/api/practice/today', headers: h });
    expect(ok.statusCode).toBe(200);
    const replay = await ctx.app.inject({ method: 'GET', url: '/api/practice/today', headers: h });
    expect(replay.statusCode).toBe(401);
  });

  it('rejects stale timestamp', async () => {
    const ts = ctx.clock.now().getTime() - 3600_000;
    const h = createSignedHeaders({ secret: SECRET, userId: 'u1', role: 'learner', method: 'GET', target: '/api/practice/today', body: '', ts });
    const r = await ctx.app.inject({ method: 'GET', url: '/api/practice/today', headers: h });
    expect(r.statusCode).toBe(401);
  });

  it('requires gateway signature for admin even with headers', async () => {
    const r = await ctx.app.inject({
      method: 'GET', url: '/api/stats/overview',
      headers: { 'x-user-id': 'admin', 'x-role': 'admin' },
    });
    expect(r.statusCode).toBe(401);
  });

  it('enforces role for admin stats', async () => {
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/overview', user: 'u1', role: 'learner' });
    expect(r.statusCode).toBe(403);
  });
});

describe('authorization matrix and canonical target', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp(); });
  afterEach(async () => { await ctx.close(); });

  it('rejects unsigned editor write when gateway secret is configured', async () => {
    const r = await ctx.app.inject({
      method: 'POST', url: '/api/questions',
      headers: { 'x-user-id': 'ed', 'x-role': 'editor', 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'q1' }),
    });
    expect(r.statusCode).toBe(401);
  });

  it('rejects learner on question write and admin on practice attempt of other user', async () => {
    const learnerWrite = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'u1', role: 'learner', body: {} });
    expect(learnerWrite.statusCode).toBe(403);
    const adminOther = await inject(ctx, { method: 'GET', url: '/api/practice/today?user_id=someone', user: 'admin', role: 'admin' });
    expect(adminOther.statusCode).toBe(200);
  });

  it('signature covers query string', async () => {
    const h = ctx.headers('u1', 'learner', 'GET', '/api/practice/today?limit=1');
    const ok = await ctx.app.inject({ method: 'GET', url: '/api/practice/today?limit=1', headers: h });
    expect(ok.statusCode).toBe(200);
    const tampered = await ctx.app.inject({ method: 'GET', url: '/api/practice/today?limit=2', headers: h });
    expect(tampered.statusCode).toBe(401);
  });
});
