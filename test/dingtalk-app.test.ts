import { describe, expect, it } from 'vitest';
import { DingTalkAppNotifier } from '../src/notifier/dingtalk-app.js';
import { buildApp } from '../src/app.js';
import { fixedClock } from '../src/config.js';
import { createSignedHeaders } from '../src/auth/auth.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('DingTalkAppNotifier', () => {
  it('gets a token, resolves unionId → userid and sends a 1:1 robot message (token cached)', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 });
      if (url.includes('/topapi/user/getbyunionid')) return jsonResponse({ errcode: 0, result: { userid: 'ding-uid' } });
      if (url.includes('/v1.0/robot/oToMessages/batchSend')) return jsonResponse({ code: '0' });
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl });
    expect(await notifier.resolveUserId('union-1')).toBe('ding-uid');
    expect(calls.filter((c) => c.url.includes('/topapi/user/getbyunionid')).length).toBe(1);
    expect(calls.some((c) => c.url.includes('/topapi/v2/user/getbyunionid'))).toBe(false);
    const result = await notifier.sendToUser('ding-uid', { userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(result.ok).toBe(true);
    const sendCall = calls.find((c) => c.url.includes('batchSend'))!;
    const payload = JSON.parse(String(sendCall.init!.body)) as Record<string, unknown>;
    expect(payload.robotCode).toBe('rc');
    expect(payload.userIds).toEqual(['ding-uid']);
    expect(payload.msgKey).toBe('sampleMarkdown');
    expect(JSON.parse(String(payload.msgParam)).title).toBe('T');
    expect(calls.filter((c) => c.url.includes('/gettoken')).length).toBe(1);
  });

  it('fails cleanly on token errors and missing userid', async () => {
    const fetchImpl = (async (url: string) => (url.includes('/gettoken') ? jsonResponse({ errcode: 40035, errmsg: 'bad' }) : jsonResponse({}, 404))) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl });
    const result = await notifier.sendToUser('ding-uid', { userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(result.ok).toBe(false);
  });
});

describe('DingTalkAppNotifier deep links', () => {
  it('renders absolute deep links when publicBaseUrl is configured', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 });
      if (url.includes('/v1.0/robot/oToMessages/batchSend')) return jsonResponse({ code: '0' });
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl, publicBaseUrl: 'https://learn.example.com/' });
    const result = await notifier.sendToUser('ding-uid', { userId: 'u1', kind: 'daily', title: 'T', body: 'B', link: '/#/practice?question=q-1' });
    expect(result.ok).toBe(true);
    const sendCall = calls.find((c) => c.url.includes('batchSend'))!;
    const payload = JSON.parse(String(sendCall.init!.body)) as { msgParam: string };
    expect(payload.msgParam).toContain('https://learn.example.com/#/practice?question=q-1');
  });
});

describe('app wiring for DingTalk app notifier', () => {
  it('resolves and stores dingtalk userid then sends via robot', async () => {
    const clock = fixedClock('2026-12-29T00:00:00.000Z');
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      if (url.includes('/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 });
      if (url.includes('/topapi/user/getbyunionid')) return jsonResponse({ errcode: 0, result: { userid: 'ding-u1' } });
      if (url.includes('/v1.0/robot/oToMessages/batchSend')) return jsonResponse({ code: '0' });
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const { app, db } = buildApp({
      config: {
        clock, dbPath: ':memory:', gatewaySecret: 'gw', auditSalt: 'a', tombstoneSalt: 't',
        timezone: 'Asia/Shanghai', random: () => 0, bootstrapUsers: { admin: 'admin' },
        dingtalk: { appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl, timeoutMs: 1000 },
      },
    });
    db.prepare("INSERT INTO users (user_id, union_id, role, status, created_at, updated_at) VALUES ('u1','u1','learner','active','t','t')").run();
    const body = { user_id: 'u1', kind: 'system', title: 'T', body: 'B' };
    const headers = {
      ...createSignedHeaders({ secret: 'gw', userId: 'admin', role: 'admin', method: 'POST', target: '/api/notifications/send', body: JSON.stringify(body), ts: clock.now().getTime() }),
      'content-type': 'application/json',
    };
    const res = await app.inject({ method: 'POST', url: '/api/notifications/send', headers, payload: JSON.stringify(body) });
    expect(res.statusCode).toBe(200);
    const row = db.prepare('SELECT dingtalk_userid FROM users WHERE user_id = ?').get('u1') as { dingtalk_userid: string };
    expect(row.dingtalk_userid).toBe('ding-u1');
    expect(calls.some((u) => u.includes('batchSend'))).toBe(true);
    await app.close();
    db.close();
  });
});

describe('DingTalkAppNotifier retry/auth semantics', () => {
  it('refreshes a stale token once after 401 and succeeds', async () => {
    let tokenCalls = 0;
    let sendCalls = 0;
    const fetchImpl = (async (url: string) => {
      if (url.includes('/gettoken')) {
        tokenCalls += 1;
        return jsonResponse({ errcode: 0, access_token: `tok-${tokenCalls}`, expires_in: 7200 });
      }
      if (url.includes('batchSend')) {
        sendCalls += 1;
        if (sendCalls === 1) return jsonResponse({}, 401);
        return jsonResponse({ code: '0' });
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl, retries: 0 });
    const r = await notifier.sendToUser('ding-uid', { userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(r.ok).toBe(true);
    expect(tokenCalls).toBe(2);
    expect(sendCalls).toBe(2);
  });

  it('does not retry non-retryable 4xx and never leaks appSecret in errors', async () => {
    let sendCalls = 0;
    const fetchImpl = (async (url: string) => {
      if (url.includes('/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 });
      if (url.includes('batchSend')) { sendCalls += 1; return jsonResponse({}, 400); }
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'super-secret-value', robotCode: 'rc', fetchImpl, retries: 2 });
    const r = await notifier.sendToUser('ding-uid', { userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(r.ok).toBe(false);
    expect(sendCalls).toBe(1);
    expect(String(r.error)).not.toContain('super-secret-value');
  });
});

describe('DingTalkAppNotifier token single-flight and resolve retry', () => {
  it('dedupes concurrent token fetches', async () => {
    let tokenCalls = 0;
    const fetchImpl = (async (url: string) => {
      if (url.includes('/gettoken')) {
        tokenCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 });
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl });
    const tokens = await Promise.all([notifier.getAccessToken(), notifier.getAccessToken(), notifier.getAccessToken()]);
    expect(tokens).toEqual(['tok', 'tok', 'tok']);
    expect(tokenCalls).toBe(1);
  });

  it('refreshes token once when getbyunionid reports an auth error', async () => {
    let tokenCalls = 0;
    let lookupCalls = 0;
    const fetchImpl = (async (url: string) => {
      if (url.includes('/gettoken')) {
        tokenCalls += 1;
        return jsonResponse({ errcode: 0, access_token: `tok-${tokenCalls}`, expires_in: 7200 });
      }
      if (url.includes('getbyunionid')) {
        lookupCalls += 1;
        if (lookupCalls === 1) return jsonResponse({ errcode: 40014, errmsg: 'invalid token' });
        return jsonResponse({ errcode: 0, result: { userid: 'ding-uid' } });
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl, retries: 0 });
    expect(await notifier.resolveUserId('union-1')).toBe('ding-uid');
    expect(tokenCalls).toBe(2);
    expect(lookupCalls).toBe(2);
  });
});

describe('DingTalkAppNotifier recipient-level failure', () => {
  it('treats a 2xx with invalidStaffIdList as failure (no silent drop)', async () => {
    const fetchImpl = (async (url: string) => {
      if (url.includes('/gettoken')) return jsonResponse({ errcode: 0, access_token: 'tok', expires_in: 7200 });
      if (url.includes('batchSend')) return jsonResponse({ code: '0', invalidStaffIdList: ['ding-uid'] });
      return jsonResponse({}, 404);
    }) as typeof fetch;
    const notifier = new DingTalkAppNotifier({ appKey: 'ak', appSecret: 'as', robotCode: 'rc', fetchImpl, retries: 0 });
    const r = await notifier.sendToUser('ding-uid', { userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(r.ok).toBe(false);
  });
});
