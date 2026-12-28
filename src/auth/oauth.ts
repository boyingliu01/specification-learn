import type { DingTalkOAuthConfig } from '../config.js';

/** Build the DingTalk OAuth2 authorize URL (new login API). */
export function buildAuthorizeUrl(cfg: DingTalkOAuthConfig, state: string): string {
  const url = new URL(cfg.authorizeUrl);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', cfg.scope);
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

/** Exchange an authorization code for a user access token. */
export async function exchangeCode(cfg: DingTalkOAuthConfig, code: string): Promise<string> {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const res = await fetchImpl(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, code, grantType: 'authorization_code' }),
  });
  if (!res.ok) throw new Error(`token exchange failed: HTTP ${res.status}`);
  const body = (await res.json()) as { accessToken?: string };
  if (!body.accessToken) throw new Error('token exchange: missing accessToken');
  return body.accessToken;
}

/** Fetch the logged-in DingTalk user's identity (unionId). */
export async function fetchUserInfo(cfg: DingTalkOAuthConfig, accessToken: string): Promise<{ unionId: string; nick?: string }> {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const res = await fetchImpl(cfg.userInfoUrl, { headers: { 'x-acs-dingtalk-access-token': accessToken } });
  if (!res.ok) throw new Error(`userinfo failed: HTTP ${res.status}`);
  const body = (await res.json()) as { unionId?: string; nick?: string };
  if (!body.unionId) throw new Error('userinfo: missing unionId');
  return { unionId: body.unionId, nick: body.nick };
}
