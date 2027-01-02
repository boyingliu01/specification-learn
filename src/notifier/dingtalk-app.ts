import type { NotificationMessage, SendResult } from './types.js';

interface BatchSendBody {
  code?: string;
  message?: string;
  invalidStaffIdList?: string[];
  flowControlledUserIds?: string[];
}

export interface DingTalkAppOptions {
  appKey: string;
  appSecret: string;
  robotCode: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  baseOapi?: string;
  baseApi?: string;
  /** Public app origin used to turn relative deep links into clickable URLs. */
  publicBaseUrl?: string;
}

/**
 * DingTalk internal-app robot notifier (outbound 1:1 messages).
 *
 * Reuses an existing DingTalk app's clientId/clientSecret + robotCode to send
 * robot messages via `v1.0/robot/oToMessages/batchSend`. It does NOT open a
 * Stream (WebSocket) connection: only one backend should own the inbound
 * Stream for a bot; this notifier is outbound-only.
 *
 * The recipient is looked up from the user's unionId via
 * `topapi/user/getbyunionid` (requires the app's contacts permission) and
 * the resolved DingTalk userid is cached by the caller.
 */
export class DingTalkAppNotifier {
  readonly channel = 'dingtalk';
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly baseOapi: string;
  private readonly baseApi: string;
  private tokenCache: { token: string; expiresAt: number } | null = null;
  private tokenPromise: Promise<string> | null = null;

  constructor(private readonly opts: DingTalkAppOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.retries = opts.retries ?? 2;
    this.baseOapi = opts.baseOapi ?? 'https://oapi.dingtalk.com';
    this.baseApi = opts.baseApi ?? 'https://api.dingtalk.com';
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.tokenCache && this.tokenCache.expiresAt > now + 60_000) return this.tokenCache.token;
    if (this.tokenPromise) return this.tokenPromise;
    this.tokenPromise = this.fetchToken(now).finally(() => { this.tokenPromise = null; });
    return this.tokenPromise;
  }

  private async fetchToken(now: number): Promise<string> {
    const url = `${this.baseOapi}/gettoken?appkey=${encodeURIComponent(this.opts.appKey)}&appsecret=${encodeURIComponent(this.opts.appSecret)}`;
    const res = await this.request(url, { method: 'GET' });
    if (!res.ok) throw new Error(`gettoken HTTP ${res.status}`);
    const body = (await res.json()) as { errcode?: number; errmsg?: string; access_token?: string; expires_in?: number };
    if (body.errcode !== undefined && body.errcode !== 0) throw new Error(`gettoken errcode ${body.errcode}: ${body.errmsg ?? ''}`);
    if (!body.access_token) throw new Error('gettoken: missing access_token');
    this.tokenCache = { token: body.access_token, expiresAt: now + (body.expires_in ?? 7200) * 1000 };
    return body.access_token;
  }

  /** Resolve our user id (DingTalk unionId) to the DingTalk staff userid needed for sending. */
  async resolveUserId(unionId: string): Promise<string | undefined> {
    let authRetried = false;
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      const outcome = await this.tryResolveUserId(unionId);
      if (outcome.ok) return outcome.userId;
      if (outcome.authFailure) {
        this.tokenCache = null;
        if (!authRetried) { authRetried = true; attempt -= 1; continue; }
        throw new Error(outcome.error);
      }
      if (!outcome.retryable) throw new Error(outcome.error);
      await this.delay(attempt);
    }
    throw new Error('getbyunionid: retries exhausted');
  }

  /** Resolve a DingTalk staff userid (inbound senderStaffId) back to our unionId user_id. */
  async resolveUnionId(staffUserId: string): Promise<string | undefined> {
    try {
      const token = await this.getAccessToken();
      const res = await this.request(`${this.baseOapi}/topapi/v2/user/get?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userid: staffUserId }),
      });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { errcode?: number; result?: { unionid?: string } };
      if (body.errcode !== undefined && body.errcode !== 0) return undefined;
      return body.result?.unionid || undefined;
    } catch {
      return undefined;
    }
  }

  private async tryResolveUserId(unionId: string): Promise<
    { ok: true; userId?: string } | { ok: false; error: string; authFailure?: boolean; retryable?: boolean }
  > {
    try {
      const token = await this.getAccessToken();
      const res = await this.request(`${this.baseOapi}/topapi/user/getbyunionid?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ unionid: unionId }),
      });
      return await this.interpretResolveResponse(res);
    } catch (e) {
      return { ok: false, error: (e as Error).message, retryable: true };
    }
  }

  private async interpretResolveResponse(res: Response): Promise<
    { ok: true; userId?: string } | { ok: false; error: string; authFailure?: boolean; retryable?: boolean }
  > {
    if (res.status === 401 || res.status === 403) return { ok: false, error: `getbyunionid HTTP ${res.status}`, authFailure: true };
    if (!res.ok) return { ok: false, error: `getbyunionid HTTP ${res.status}`, retryable: res.status >= 500 || res.status === 429 };
    const body = (await res.json()) as { errcode?: number; errmsg?: string; result?: { userid?: string } };
    return this.interpretResolveBody(body);
  }

  private interpretResolveBody(body: { errcode?: number; errmsg?: string; result?: { userid?: string } }): 
    { ok: true; userId?: string } | { ok: false; error: string; authFailure?: boolean; retryable?: boolean } {
    if (body.errcode === undefined || body.errcode === 0) return { ok: true, userId: body.result?.userid || undefined };
    const error = `getbyunionid errcode ${body.errcode}: ${body.errmsg ?? ''}`;
    if (this.isAuthFailureCode(String(body.errcode))) return { ok: false, error, authFailure: true };
    return { ok: false, error, retryable: false };
  }

  /** Send a 1:1 robot message to a DingTalk staff userid. */
  async sendToUser(dingTalkUserId: string, msg: NotificationMessage): Promise<SendResult> {
    let lastError: string | undefined;
    let failureClass: SendResult['failureClass'] = 'unknown';
    let authRetried = false;
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      const outcome = await this.trySendOnce(dingTalkUserId, msg);
      if (outcome.ok) return { ok: true };
      lastError = outcome.error;
      failureClass = outcome.failureClass;
      if (outcome.authFailure) {
        this.tokenCache = null;
        if (!authRetried) { authRetried = true; attempt -= 1; continue; }
        return { ok: false, error: lastError, failureClass };
      }
      if (!outcome.retryable) return { ok: false, error: lastError, failureClass };
      await this.delay(attempt);
    }
    return { ok: false, error: lastError, failureClass };
  }

  private absoluteLink(link: string): string {
    if (!this.opts.publicBaseUrl || !link.startsWith('/')) return link;
    return `${this.opts.publicBaseUrl.replace(/\/+$/, '')}${link}`;
  }

  private async trySendOnce(dingTalkUserId: string, msg: NotificationMessage): Promise<
    { ok: true } | { ok: false; error: string; failureClass: SendResult['failureClass']; authFailure?: boolean; retryable?: boolean }
  > {
    try {
      const token = await this.getAccessToken();
      const text = `### ${msg.title}\n\n${msg.body}${msg.link ? `\n\n${this.absoluteLink(msg.link)}` : ''}`;
      const res = await this.request(`${this.baseApi}/v1.0/robot/oToMessages/batchSend`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-acs-dingtalk-access-token': token },
        body: JSON.stringify({
          robotCode: this.opts.robotCode,
          userIds: [dingTalkUserId],
          msgKey: 'sampleMarkdown',
          msgParam: JSON.stringify({ title: msg.title, text }),
        }),
      });
      return await this.interpretSendResponse(res);
    } catch (e) {
      return { ok: false, error: (e as Error).message, failureClass: 'unknown', retryable: true };
    }
  }

  private async interpretSendResponse(res: Response): Promise<
    { ok: true } | { ok: false; error: string; failureClass: SendResult['failureClass']; authFailure?: boolean; retryable?: boolean }
  > {
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: `HTTP ${res.status}`, failureClass: 'definitely_failed', authFailure: true };
    }
    if (!res.ok) {
      const retryable = res.status >= 500 || res.status === 429;
      return { ok: false, error: `HTTP ${res.status}`, failureClass: 'definitely_failed', retryable };
    }
    const body = (await res.json().catch(() => ({}))) as BatchSendBody;
    return this.interpretBodyCode(body);
  }

  private interpretBodyCode(body: BatchSendBody): { ok: true } | { ok: false; error: string; failureClass: SendResult['failureClass']; authFailure?: boolean; retryable?: boolean } {
    if (this.isAuthFailureCode(body.code)) {
      return { ok: false, error: `code ${body.code}: ${body.message ?? ''}`, failureClass: 'definitely_failed', authFailure: true };
    }
    if (!this.isSuccessCode(body.code)) {
      return { ok: false, error: `code ${body.code}: ${body.message ?? ''}`, failureClass: 'definitely_failed', retryable: false };
    }
    if ((body.invalidStaffIdList?.length ?? 0) > 0 || (body.flowControlledUserIds?.length ?? 0) > 0) {
      return { ok: false, error: 'batchSend: recipient rejected or rate limited', failureClass: 'definitely_failed', retryable: false };
    }
    return { ok: true };
  }

  private isSuccessCode(code: string | undefined): boolean {
    return code === undefined || code === '' || code === '0';
  }

  private isAuthFailureCode(code: string | undefined): boolean {
    return code === '40014' || code === 'InvalidAuthentication' || code === 'InvalidToken';
  }

  private async delay(attempt: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, Math.min(2000, 200 * 2 ** attempt)));
  }
}
