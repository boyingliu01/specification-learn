import { describe, expect, it, beforeEach } from 'vitest';
import { clearIdentity, getIdentity, setIdentity } from './state.js';
import { parseHash, routeToPage } from './router.js';
import { dateOnly, num, pct, truncate, bytes } from './format.js';
import { createApi, ApiError, newIdempotencyKey } from './api.js';

describe('state identity (sessionStorage single key)', () => {
  beforeEach(() => sessionStorage.clear());
  it('sets, gets and clears sl_identity', () => {
    expect(getIdentity()).toBeNull();
    setIdentity({ user_id: 'u1', role: 'learner' });
    expect(getIdentity()).toEqual({ user_id: 'u1', role: 'learner' });
    clearIdentity();
    expect(getIdentity()).toBeNull();
  });
  it('rejects malformed identity', () => {
    sessionStorage.setItem('sl_identity', '{"user_id":""}');
    expect(getIdentity()).toBeNull();
  });
});

describe('router', () => {
  it('parses all routes and params', () => {
    expect(parseHash('#/practice').name).toBe('practice');
    expect(parseHash('#/learn').name).toBe('learn');
    expect(parseHash('#/recheck/12').params.id).toBe('12');
    expect(parseHash('#/admin/questions').name).toBe('admin-questions');
    expect(parseHash('#/admin/feedback').name).toBe('admin-feedback');
    expect(parseHash('#/admin/stats').name).toBe('admin-stats');
    expect(parseHash('#/admin/audit').name).toBe('admin-audit');
    expect(parseHash('#/login').name).toBe('login');
    expect(parseHash('').name).toBe('practice');
  });
  it('maps route names to page components', () => {
    expect(routeToPage({ name: 'admin', params: {} })).toBe('AdminHome');
    expect(routeToPage({ name: 'unknown', params: {} })).toBe('Practice');
  });
});

describe('format', () => {
  it('pct/num/date/truncate/bytes', () => {
    expect(pct(0.856)).toBe('85.6%');
    expect(pct(null)).toBe('—');
    expect(num(1.2345, 2)).toBe('1.23');
    expect(dateOnly('2026-12-27T10:00:00Z')).toBe('2026-12-27');
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(bytes(2048)).toBe('2 KB');
  });
});

describe('api client', () => {
  beforeEach(() => sessionStorage.clear());
  it('sends identity headers and parses json', async () => {
    setIdentity({ user_id: 'u1', role: 'learner' });
    let seen: any;
    const api = createApi({ fetchImpl: (async (_url: string, init: any) => { seen = init; return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ ok: true }) }; }) as any });
    const r = await api.get('/api/x');
    expect(r).toEqual({ ok: true });
    expect(seen.headers['x-user-id']).toBe('u1');
    expect(seen.headers['x-role']).toBe('learner');
  });
  it('401 clears identity and calls onUnauthorized', async () => {
    setIdentity({ user_id: 'u1', role: 'admin' });
    let called = false;
    const api = createApi({ fetchImpl: (async () => ({ ok: false, status: 401, headers: new Headers(), json: async () => ({}) })) as any, onUnauthorized: () => { called = true; } });
    await expect(api.get('/api/admin/audit')).rejects.toBeInstanceOf(ApiError);
    expect(called).toBe(true);
    expect(getIdentity()).toBeNull();
  });
  it('403 throws ApiError with message', async () => {
    const api = createApi({ fetchImpl: (async () => ({ ok: false, status: 403, headers: new Headers(), json: async () => ({ error: '权限不足' }) })) as any });
    await expect(api.get('/api/stats/overview')).rejects.toThrow('权限不足');
  });
  it('csv responses return text', async () => {
    const api = createApi({ fetchImpl: (async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'text/csv' }), text: async () => 'a,b\n1,2' })) as any });
    const t = await api.get<string>('/api/stats/report?format=csv');
    expect(t).toContain('a,b');
  });
  it('idempotency key is non-empty and unique', () => {
    expect(newIdempotencyKey().length).toBeGreaterThan(4);
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
  });
});
