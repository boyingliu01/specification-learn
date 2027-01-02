import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildApp } from '../src/app.js';
import { fixedClock } from '../src/config.js';
import { createSignedHeaders } from '../src/auth/auth.js';
import { SESSION_COOKIE, OAUTH_STATE_COOKIE } from '../src/auth/session.js';
import { runSchedulerTick } from '../src/scheduler/loop.js';

const TOKEN_URL = 'https://ding.example/token';
const USERINFO_URL = 'https://ding.example/me';
const AUTHORIZE_URL = 'https://ding.example/oauth2/auth';

function oauthFetch(opts: { tokenStatus?: number; userStatus?: number; unionId?: string } = {}): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u === TOKEN_URL) {
      if (opts.tokenStatus && opts.tokenStatus !== 200) return new Response('{}', { status: opts.tokenStatus });
      const body = JSON.parse(String(init?.body ?? '{}')) as { code?: string };
      if (body.code !== 'good-code') return new Response('{}', { status: 400 });
      return new Response(JSON.stringify({ accessToken: 'tok-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u === USERINFO_URL) {
      if (opts.userStatus && opts.userStatus !== 200) return new Response('{}', { status: opts.userStatus });
      return new Response(JSON.stringify({ unionId: opts.unionId ?? 'ding-u1', nick: 'Ding User' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

function makeApp(opts: { gatewaySecret?: string; devLogin?: boolean; oauthFetchImpl?: typeof fetch; oauth?: boolean; clock?: ReturnType<typeof fixedClock> } = {}) {
  const clock = opts.clock ?? fixedClock('2026-12-29T00:00:00.000Z');
  const oauth = opts.oauth === false ? undefined : {
    clientId: 'cid', clientSecret: 'csec', redirectUri: 'https://learn.example/auth/callback',
    authorizeUrl: AUTHORIZE_URL, tokenUrl: TOKEN_URL, userInfoUrl: USERINFO_URL, scope: 'openid',
    fetchImpl: opts.oauthFetchImpl ?? oauthFetch(),
  };
  const { app, db } = buildApp({
    config: {
      clock, dbPath: ':memory:', gatewaySecret: opts.gatewaySecret,
      auditSalt: 'a', tombstoneSalt: 't', timezone: 'Asia/Shanghai', random: () => 0,
      bootstrapUsers: { admin: 'admin' },
      auth: { sessionSecret: 'session-secret', devLogin: opts.devLogin ?? true, ttlSeconds: 3600, cookieSecure: false, cookieName: 'sl_session', dingtalkOauth: oauth },
    },
  });
  return { app, db, clock };
}

function cookieValue(res: { headers: Record<string, unknown> }, name: string): string | null {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? [raw] : [];
  for (const item of list) {
    const first = item.split(';')[0]!;
    const eq = first.indexOf('=');
    if (first.slice(0, eq) === name) return decodeURIComponent(first.slice(eq + 1));
  }
  return null;
}

describe('embedded auth: dev login + sessions', () => {
  let ctx: ReturnType<typeof makeApp>;
  beforeEach(() => { ctx = makeApp(); });
  afterEach(async () => { await ctx.app.close(); ctx.db.close(); });

  it('unauthenticated /api/me → 401; /auth/config reports modes', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/api/me' })).statusCode).toBe(401);
    const cfg = await ctx.app.inject({ method: 'GET', url: '/auth/config' });
    expect(cfg.statusCode).toBe(200);
    expect(cfg.json()).toMatchObject({ oauthEnabled: true, devLogin: true });
  });

  it('dev-login as bootstrap admin sets a session cookie; /api/me returns admin', async () => {
    const login = await ctx.app.inject({ method: 'GET', url: '/auth/dev-login?user=admin' });
    expect(login.statusCode).toBe(302);
    expect(login.headers.location).toBe('/');
    const sid = cookieValue(login, SESSION_COOKIE);
    expect(sid).toBeTruthy();
    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `${SESSION_COOKIE}=${sid}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ user_id: 'admin', role: 'admin' });
  });

  it('dev-login for an unknown user auto-provisions a learner', async () => {
    const login = await ctx.app.inject({ method: 'GET', url: '/auth/dev-login?user=u-new' });
    expect(login.statusCode).toBe(302);
    const sid = cookieValue(login, SESSION_COOKIE)!;
    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `${SESSION_COOKIE}=${sid}` } });
    expect(me.json()).toEqual({ user_id: 'u-new', role: 'learner' });
    const row = ctx.db.prepare('SELECT user_id, role FROM users WHERE user_id = ?').get('u-new') as { user_id: string; role: string };
    expect(row).toEqual({ user_id: 'u-new', role: 'learner' });
  });

  it('tampered / expired session cookies are rejected', async () => {
    const login = await ctx.app.inject({ method: 'GET', url: '/auth/dev-login?user=admin' });
    const sid = cookieValue(login, SESSION_COOKIE)!;
    const tampered = `${sid.slice(0, -2)}xx`;
    expect((await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `${SESSION_COOKIE}=${tampered}` } })).statusCode).toBe(401);
    ctx.clock.advanceDays(2);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `${SESSION_COOKIE}=${sid}` } })).statusCode).toBe(401);
  });

  it('dev-login disabled → 404; logout clears the cookie', async () => {
    const disabled = makeApp({ devLogin: false });
    expect((await disabled.app.inject({ method: 'GET', url: '/auth/dev-login?user=admin' })).statusCode).toBe(404);
    await disabled.app.close(); disabled.db.close();
    const res = await ctx.app.inject({ method: 'GET', url: '/auth/logout' });
    expect(res.statusCode).toBe(302);
    expect(res.headers['set-cookie']).toContain('Max-Age=0');
  });

  it('gateway-signed requests still authenticate without a cookie', async () => {
    const gw = makeApp({ gatewaySecret: 'gw-secret', devLogin: false, oauth: false });
    const h = createSignedHeaders({ secret: 'gw-secret', userId: 'admin', role: 'admin', method: 'GET', target: '/api/me', body: '', ts: gw.clock.now().getTime() });
    const me = await gw.app.inject({ method: 'GET', url: '/api/me', headers: h });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ user_id: 'admin', role: 'admin' });
    await gw.app.close(); gw.db.close();
  });
});

describe('embedded auth: DingTalk OAuth flow', () => {
  it('login builds authorize URL with state; callback exchanges code and creates session + user', async () => {
    const ctx = makeApp();
    const login = await ctx.app.inject({ method: 'GET', url: '/auth/login' });
    expect(login.statusCode).toBe(302);
    const loc = new URL(String(login.headers.location));
    expect(`${loc.origin}${loc.pathname}`).toBe(AUTHORIZE_URL);
    expect(loc.searchParams.get('client_id')).toBe('cid');
    expect(loc.searchParams.get('response_type')).toBe('code');
    const state = loc.searchParams.get('state')!;
    expect(state.length).toBeGreaterThan(8);
    const stateCookie = cookieValue(login, OAUTH_STATE_COOKIE);
    expect(stateCookie).toBe(state);

    const cb = await ctx.app.inject({
      method: 'GET', url: `/auth/callback?code=good-code&state=${encodeURIComponent(state)}`,
      headers: { cookie: `${OAUTH_STATE_COOKIE}=${stateCookie}` },
    });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe('/');
    const sid = cookieValue(cb, SESSION_COOKIE);
    expect(sid).toBeTruthy();
    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `${SESSION_COOKIE}=${sid}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ user_id: 'ding-u1', role: 'learner' });
    const row = ctx.db.prepare('SELECT user_id, union_id, role FROM users WHERE user_id = ?').get('ding-u1') as Record<string, unknown>;
    expect(row).toMatchObject({ user_id: 'ding-u1', union_id: 'ding-u1', role: 'learner' });
    await ctx.app.close(); ctx.db.close();
  });

  it('rejects a mismatched state and upstream token failures (502)', async () => {
    const ctx = makeApp();
    const bad = await ctx.app.inject({ method: 'GET', url: '/auth/callback?code=good-code&state=nope', headers: { cookie: `${OAUTH_STATE_COOKIE}=other` } });
    expect(bad.statusCode).toBe(400);
    await ctx.app.close(); ctx.db.close();

    const ctx2 = makeApp({ oauthFetchImpl: oauthFetch({ tokenStatus: 500 }) });
    const login = await ctx2.app.inject({ method: 'GET', url: '/auth/login' });
    const state = new URL(String(login.headers.location)).searchParams.get('state')!;
    const cb = await ctx2.app.inject({ method: 'GET', url: `/auth/callback?code=good-code&state=${encodeURIComponent(state)}`, headers: { cookie: `${OAUTH_STATE_COOKIE}=${state}` } });
    expect(cb.statusCode).toBe(502);
    await ctx2.app.close(); ctx2.db.close();
  });

  it('session role follows DB role changes and disabled/deleted accounts are blocked', async () => {
    const ctx = makeApp();
    const login = await ctx.app.inject({ method: 'GET', url: '/auth/dev-login?user=u-role' });
    const sid = cookieValue(login, SESSION_COOKIE)!;
    const cookie = { cookie: `${SESSION_COOKIE}=${sid}` };
    expect((await ctx.app.inject({ method: 'GET', url: '/api/me', headers: cookie })).json().role).toBe('learner');
    ctx.db.prepare("UPDATE users SET role = 'admin' WHERE user_id = 'u-role'").run();
    expect((await ctx.app.inject({ method: 'GET', url: '/api/me', headers: cookie })).json().role).toBe('admin');
    ctx.db.prepare("UPDATE users SET status = 'disabled' WHERE user_id = 'u-role'").run();
    expect((await ctx.app.inject({ method: 'GET', url: '/api/me', headers: cookie })).statusCode).toBe(403);
    await ctx.app.close(); ctx.db.close();
  });

  it('no OAuth config and no dev login → /auth/login is 503', async () => {
    const ctx = makeApp({ oauth: false, devLogin: false });
    expect((await ctx.app.inject({ method: 'GET', url: '/auth/login' })).statusCode).toBe(503);
    await ctx.app.close(); ctx.db.close();
  });
});

describe('health version + scheduler loop', () => {
  it('health reports the package.json version', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const ctx = makeApp();
    const h = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(h.json().version).toBe(pkg.version);
    await ctx.app.close(); ctx.db.close();
  });

  it('runCleanup removes old rows, records a scheduler run, and is idempotent per day', async () => {
    const ctx = makeApp();
    ctx.db.prepare("INSERT INTO notification_log (user_id, channel, kind, business_date, payload_json, status, created_at) VALUES ('u1','log','daily','2025-01-01','{}','sent',?)").run('2025-01-01T00:00:00.000Z');
    // reuse the app's scheduler via buildApp return
    const built = buildApp({ config: { clock: ctx.clock, dbPath: ':memory:', auditSalt: 'a', tombstoneSalt: 't', timezone: 'Asia/Shanghai', random: () => 0, bootstrapUsers: { admin: 'admin' }, auth: { sessionSecret: 's', devLogin: true, ttlSeconds: 3600, cookieSecure: false, cookieName: 'sl_session' } } });
    built.db.prepare("INSERT INTO notification_log (user_id, channel, kind, business_date, payload_json, status, created_at) VALUES ('u1','log','daily','2025-01-01','{}','sent',?)").run('2025-01-01T00:00:00.000Z');
    const r1 = await built.scheduler.runCleanup();
    expect(r1.task).toBe('cleanup');
    expect((built.db.prepare('SELECT COUNT(*) AS c FROM notification_log').get() as { c: number }).c).toBe(0);
    const r2 = await built.scheduler.runCleanup();
    expect(r2.skipped).toBe(true);
    const run = built.db.prepare("SELECT status FROM scheduler_runs WHERE task = 'cleanup'").get() as { status: string };
    expect(run.status).toBe('success');
    await built.app.close(); built.db.close();
    await ctx.app.close(); ctx.db.close();
  });

  it('runSchedulerTick calls runAll, runWeekly, runCleanup and runBackup in order', async () => {
    const calls: string[] = [];
    const stub = {
      runAll: vi.fn(async () => { calls.push('all'); return []; }),
      runWeekly: vi.fn(async () => { calls.push('weekly'); return { task: 'weekly', sent: 0, skippedUsers: 0, failed: 0 }; }),
      runCleanup: vi.fn(async () => { calls.push('cleanup'); return { task: 'cleanup', sent: 0, skippedUsers: 0, failed: 0 }; }),
      runBackup: vi.fn(async () => { calls.push('backup'); return { task: 'backup', sent: 0, skippedUsers: 0, failed: 0 }; }),
    };
    await runSchedulerTick(stub as never);
    expect(calls).toEqual(['all', 'weekly', 'cleanup', 'backup']);
  });
});
