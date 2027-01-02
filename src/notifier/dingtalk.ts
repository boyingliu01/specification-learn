import type { NotificationMessage, Notifier, SendResult } from './types.js';

export interface DingTalkOptions {
  webhook: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  publicBaseUrl?: string;
}

/** DingTalk webhook (group robot / work notification gateway) client. */
export class DingTalkNotifier implements Notifier {
  readonly channel = 'dingtalk';
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retries: number;

  constructor(private readonly opts: DingTalkOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.retries = opts.retries ?? 2;
  }

  private absoluteLink(link: string): string {
    if (!this.opts.publicBaseUrl || !link.startsWith('/')) return link;
    return `${this.opts.publicBaseUrl.replace(/\/+$/, '')}${link}`;
  }

  buildPayload(msg: NotificationMessage): Record<string, unknown> {
    const escape = (v: string) => v.replace(/[\[\]()<>]/g, (m) => `\\${m}`);
    const link = msg.link ? `\n\n${escape(this.absoluteLink(msg.link))}` : '';
    const text = `### ${escape(msg.title)}\n\n${escape(msg.body)}${link}`;
    return {
      msgtype: 'markdown',
      markdown: { title: escape(msg.title), text },
      at: { isAtAll: false },
    };
  }

  async send(msg: NotificationMessage): Promise<SendResult> {
    let lastError: string | undefined;
    let lastFailureClass: SendResult['failureClass'] = 'unknown';
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        const res = await this.fetchImpl(this.opts.webhook, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(this.buildPayload(msg)),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          lastFailureClass = 'definitely_failed';
          continue;
        }
        const json = (await res.json().catch(() => ({}))) as { errcode?: number; errmsg?: string };
        if (json.errcode !== undefined && json.errcode !== 0) {
          lastError = `errcode ${json.errcode}: ${json.errmsg ?? ''}`;
          lastFailureClass = 'definitely_failed';
          continue;
        }
        return { ok: true };
      } catch (e) {
        lastError = (e as Error).message;
        lastFailureClass = (e as Error).name === 'AbortError' ? 'unknown' : 'unknown';
      }
    }
    return { ok: false, error: lastError, failureClass: lastFailureClass };
  }
}
