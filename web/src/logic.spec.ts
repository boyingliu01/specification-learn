import { describe, expect, it, beforeEach } from 'vitest';
import { clearIdentity, getIdentity, setIdentity } from './state.js';
import { parseHash, routeToPage, navigate } from './router.js';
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
    expect(parseHash('#/practice?question=q-1').params.question).toBe('q-1');
    expect(parseHash('#/recheck').name).toBe('learn');
  });
  it('maps route names to page components', () => {
    expect(routeToPage({ name: 'admin', params: {} })).toBe('AdminHome');
    expect(routeToPage({ name: 'unknown', params: {} })).toBe('Practice');
    const names: [string, string][] = [
      ['login', 'Login'], ['practice', 'Practice'], ['learn', 'Learn'], ['recheck', 'Recheck'],
      ['admin-questions', 'AdminQuestions'], ['admin-feedback', 'AdminFeedback'], ['admin-stats', 'AdminStats'],
      ['admin-audit', 'AdminAudit'], ['admin-users', 'AdminUsers'], ['admin-maintenance', 'AdminMaintenance'],
      ['feynman', 'Feynman'],
    ];
    for (const [name, page] of names) expect(routeToPage({ name, params: {} })).toBe(page);
  });
  it('parses remaining routes and navigates with encoded params', () => {
    expect(parseHash('#/admin/users').name).toBe('admin-users');
    expect(parseHash('#/admin/maintenance').name).toBe('admin-maintenance');
    expect(parseHash('#/feynman').name).toBe('feynman');
    expect(parseHash('#/recheck/a%20b').params.id).toBe('a b');
    navigate('recheck', { id: 'a b' });
    expect(location.hash).toBe('#/recheck/a%20b');
    navigate('learn');
    expect(location.hash).toBe('#/learn');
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
    expect(pct(Number.NaN)).toBe('—');
    expect(pct(undefined)).toBe('—');
    expect(num(null)).toBe('—');
    expect(num(Number.NaN)).toBe('—');
    expect(dateOnly(null)).toBe('—');
    expect(truncate('abc', 5)).toBe('abc');
    expect(bytes(10)).toBe('10 B');
    expect(bytes(2 * 1024 * 1024)).toBe('2 MB');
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
  it('sends JSON bodies for post/put/patch/del and handles FormData', async () => {
    const calls: { url: string; init: any }[] = [];
    const fetchImpl = (async (url: string, init: any) => {
      calls.push({ url, init });
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ ok: true }) };
    }) as any;
    const api = createApi({ base: 'http://x', fetchImpl });
    await api.post('/a', { n: 1 });
    await api.put('/b', { n: 2 });
    await api.patch('/c', { n: 3 });
    await api.del('/d');
    const form = new FormData();
    form.append('k', 'v');
    await api.post('/e', form);
    expect(calls[0].url).toBe('http://x/a');
    expect(calls[0].init.headers['content-type']).toBe('application/json');
    expect(calls[1].init.method).toBe('PUT');
    expect(calls[2].init.method).toBe('PATCH');
    expect(calls[3].init.method).toBe('DELETE');
    expect(calls[4].init.headers['content-type']).toBeUndefined();
  });
  it('handles 204, non-ok errors, default messages, and rawText', async () => {
    const api204 = createApi({ fetchImpl: (async () => ({ ok: true, status: 204, headers: new Headers() })) as any });
    await expect(api204.get('/empty')).resolves.toBeUndefined();
    const api401 = createApi({ fetchImpl: (async () => ({ ok: false, status: 401, headers: new Headers(), json: async () => { throw new Error('bad json'); } })) as any });
    await expect(api401.get('/x')).rejects.toThrow('未登录或签名无效');
    const api500 = createApi({ fetchImpl: (async () => ({ ok: false, status: 500, headers: new Headers(), json: async () => { throw new Error('bad json'); } })) as any });
    await expect(api500.get('/x')).rejects.toThrow('HTTP 500');
    const apiErr = createApi({ fetchImpl: (async () => ({ ok: false, status: 400, headers: new Headers(), json: async () => ({ error: 'bad' }) })) as any });
    await expect(apiErr.get('/x')).rejects.toThrow('bad');
    const apiRaw = createApi({ fetchImpl: (async (url: string) => url.endsWith('/ok')
      ? { ok: true, status: 200, headers: new Headers(), text: async () => 'raw' }
      : { ok: false, status: 404, headers: new Headers() }) as any });
    await expect(apiRaw.rawText('/ok')).resolves.toBe('raw');
    await expect(apiRaw.rawText('/no')).rejects.toThrow('HTTP 404');
  });
});
