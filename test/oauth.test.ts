import { describe, expect, it } from 'vitest';
import { buildAuthorizeUrl, exchangeCode, fetchUserInfo } from '../src/auth/oauth.js';

const cfg = {
  clientId: 'cid', clientSecret: 'csec', redirectUri: 'https://learn.example/auth/callback',
  authorizeUrl: 'https://ding.example/oauth2/auth', tokenUrl: 'https://ding.example/token',
  userInfoUrl: 'https://ding.example/me', scope: 'openid',
};

describe('dingtalk oauth helpers', () => {
  it('builds the authorize URL with all required params', () => {
    const u = new URL(buildAuthorizeUrl(cfg, 'state-1'));
    expect(u.origin + u.pathname).toBe('https://ding.example/oauth2/auth');
    expect(u.searchParams.get('client_id')).toBe('cid');
    expect(u.searchParams.get('redirect_uri')).toBe('https://learn.example/auth/callback');
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('scope')).toBe('openid');
    expect(u.searchParams.get('state')).toBe('state-1');
  });
  it('exchangeCode posts the JSON body and reads accessToken', async () => {
    let seenBody: Record<string, unknown> = {};
    const f = (async (_url: string, init?: RequestInit) => {
      seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ accessToken: 'tok' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const token = await exchangeCode({ ...cfg, fetchImpl: f }, 'code-1');
    expect(token).toBe('tok');
    expect(seenBody).toEqual({ clientId: 'cid', clientSecret: 'csec', code: 'code-1', grantType: 'authorization_code' });
  });
  it('exchangeCode and fetchUserInfo fail on non-2xx / missing fields', async () => {
    const fail = (async () => new Response('{}', { status: 500 })) as typeof fetch;
    await expect(exchangeCode({ ...cfg, fetchImpl: fail }, 'c')).rejects.toThrow(/token exchange failed/);
    await expect(fetchUserInfo({ ...cfg, fetchImpl: fail }, 'tok')).rejects.toThrow(/userinfo failed/);
    const noUnion = (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch;
    await expect(fetchUserInfo({ ...cfg, fetchImpl: noUnion }, 'tok')).rejects.toThrow(/missing unionId/);
  });
  it('fetchUserInfo sends the access token header and returns unionId', async () => {
    let seenHeader: string | null = null;
    const f = (async (_url: string, init?: RequestInit) => {
      seenHeader = new Headers(init?.headers).get('x-acs-dingtalk-access-token');
      return new Response(JSON.stringify({ unionId: 'u-9', nick: 'nick' }), { status: 200 });
    }) as typeof fetch;
    const info = await fetchUserInfo({ ...cfg, fetchImpl: f }, 'tok');
    expect(seenHeader).toBe('tok');
    expect(info).toEqual({ unionId: 'u-9', nick: 'nick' });
  });
});
