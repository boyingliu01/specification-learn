import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { fixedClock } from '../src/config.js';
import { createSignedHeaders } from '../src/auth/auth.js';

const SECRET = 'test-secret';

function makeApp(staticDir: string) {
  const clock = fixedClock('2026-12-27T22:30:00.000Z');
  const { app, db } = buildApp({
    config: {
      clock, dbPath: ':memory:', gatewaySecret: SECRET,
      auditSalt: 'a', tombstoneSalt: 't', timezone: 'Asia/Shanghai', random: () => 0,
      bootstrapUsers: { admin: 'admin' }, staticDir,
    },
  });
  const call = async (method: string, url: string, user = 'admin', role = 'admin') => {
    const target = url;
    const h = createSignedHeaders({ secret: SECRET, userId: user, role: role as any, method, target, body: '', ts: clock.now().getTime() });
    return app.inject({ method: method as any, url, headers: h });
  };
  return { app, db, call, close: async () => { await app.close(); db.close(); } };
}

describe('static hosting (v7)', () => {
  let tmp: string;
  let app: ReturnType<typeof makeApp>;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-static-'));
    fs.mkdirSync(path.join(tmp, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><html><body>SPA</body></html>');
    fs.writeFileSync(path.join(tmp, 'assets', 'app.js'), 'console.log(1)');
    fs.writeFileSync(path.join(tmp, '.secret'), 'nope');
    app = makeApp(tmp);
  });
  afterEach(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

  it('GET / serves index.html with CSP and no-cache; assets served with nosniff', async () => {
    const r = await app.app.inject({ method: 'GET', url: '/' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/html');
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.body).toContain('SPA');
    const js = await app.app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toContain('javascript');
    expect(js.headers['x-content-type-options']).toBe('nosniff');
  });

  it('blocks traversal, hidden files, directories and missing files', async () => {
    for (const url of ['/assets/../package.json', '/assets/%2e%2e/package.json', '/assets/.secret', '/assets/']) {
      const r = await app.app.inject({ method: 'GET', url });
      expect(r.statusCode, url).toBe(404);
    }
  });

  it('non-GET on static paths → 405; /api/health unaffected', async () => {
    const post = await app.app.inject({ method: 'POST', url: '/' });
    expect(post.statusCode).toBe(405);
    const health = await app.app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
  });

  it('missing staticDir → GET / 404', async () => {
    const a2 = makeApp(path.join(tmp, 'does-not-exist'));
    const r = await a2.app.inject({ method: 'GET', url: '/' });
    expect(r.statusCode).toBe(404);
    await a2.close();
  });

  it('/api/admin/dashboard [admin] returns aggregated fields; learner 403', async () => {
    const ok = await app.call('GET', '/api/admin/dashboard', 'admin', 'admin');
    expect(ok.statusCode).toBe(200);
    expect(Object.keys(ok.json())).toEqual(['users', 'questions', 'attempts', 'open_feedback', 'pending_feynman', 'last_scheduler', 'recent_audit', 'must_know']);
    const learner = await app.call('GET', '/api/admin/dashboard', 'u1', 'learner');
    expect(learner.statusCode).toBe(403);
    const anon = await app.app.inject({ method: 'GET', url: '/api/admin/dashboard' });
    expect(anon.statusCode).toBe(401);
  });
});

describe('v7 fail-closed without gateway secret', () => {
  it('non-public route without GATEWAY_SECRET → 401 even with admin header', async () => {
    const clock = fixedClock('2026-12-27T22:30:00.000Z');
    const { app, db } = buildApp({ config: { clock, dbPath: ':memory:', auditSalt: 'a', tombstoneSalt: 't', timezone: 'Asia/Shanghai', random: () => 0, bootstrapUsers: { admin: 'admin' } } });
    const r = await app.inject({ method: 'GET', url: '/api/admin/dashboard', headers: { 'x-user-id': 'admin', 'x-role': 'admin' } });
    expect(r.statusCode).toBe(401);
    // public health still ok
    const h = await app.inject({ method: 'GET', url: '/api/health' });
    expect(h.statusCode).toBe(200);
    await app.close(); db.close();
  });
});
