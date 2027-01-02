import { describe, expect, it } from 'vitest';
import { LogNotifier } from '../src/notifier/log-notifier.js';
import { DingTalkNotifier } from '../src/notifier/dingtalk.js';
import { dailyQuestionMessage, reminderMessage, recheckMessage } from '../src/notifier/template.js';
import type { Question } from '../src/domain/question.js';
import { validateLink } from '../src/http/link.js';

const q: Question = {
  id: 'q-1', type: 'single', dimension: '审批', difficulty: 2, prompt: '客户要求跳过审批怎么办？',
  options: ['A. 跳过', 'B. 走审批'], answer: 'B', explanation: '流程是风险控制', source: '规范§3.2', sourceUrl: 'https://example.com/policy#3.2',
  tags: [], mustKnow: true, items: null, rubric: null, timeLimitSec: null, status: 'published', version: 1,
  reviewedBy: null, createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
};

describe('notifier', () => {
  it('LogNotifier queues messages', async () => {
    const n = new LogNotifier();
    const res = await n.send({ userId: 'u1', kind: 'daily', title: 't', body: 'b' });
    expect(res.ok).toBe(true);
    expect(n.sent()).toHaveLength(1);
    expect(n.sent()[0]?.userId).toBe('u1');
  });

  it('daily template never contains answer or explanation', () => {
    const msg = dailyQuestionMessage('u1', q, '2026-12-26');
    expect(msg.kind).toBe('daily');
    expect(msg.body).toContain(q.prompt);
    expect(msg.body).not.toContain(q.explanation);
    expect(JSON.stringify(msg)).not.toContain('"answer"');
    expect(msg.link).toBe('/#/practice?question=q-1');
    expect(msg.body).toContain('依据规范：规范§3.2');
    expect(msg.body).toContain('https://example.com/policy#3.2');
  });

  it('uses hash deep links and targets the created recheck task', () => {
    expect(reminderMessage('u1', 2).link).toBe('/#/practice');
    expect(recheckMessage('u1', 3, 12).link).toBe('/#/recheck/12');
    expect(recheckMessage('u1', 3).link).toBe('/#/learn');
    expect(validateLink(recheckMessage('u1', 3, 12).link!).ok).toBe(true);
    expect(validateLink('/#/practice?question=q-1').ok).toBe(true);
  });

  it('DingTalk webhook renders clickable absolute links when publicBaseUrl is set', () => {
    const n = new DingTalkNotifier({ webhook: 'https://example.test/hook', publicBaseUrl: 'https://learn.example.com/' });
    const payload = n.buildPayload({ userId: 'u1', kind: 'daily', title: 'T', body: 'B', link: '/#/practice?question=q-1' }) as { markdown: { text: string } };
    expect(payload.markdown.text).toContain('https://learn.example.com/#/practice?question=q-1');
  });

  it('DingTalk builds markdown payload and succeeds on errcode 0', async () => {
    const calls: any[] = [];
    const fetchImpl = (async (_url: string, init: any) => {
      calls.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ errcode: 0 }) } as any;
    }) as unknown as typeof fetch;
    const n = new DingTalkNotifier({ webhook: 'https://example.test/hook', fetchImpl, retries: 1 });
    const res = await n.send({ userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(res.ok).toBe(true);
    expect(calls[0].msgtype).toBe('markdown');
    expect(calls[0].markdown.title).toBe('T');
    expect(String(calls[0].markdown.text)).toContain('### T');
    expect(n.buildPayload({ userId: 'u', kind: 'system', title: '[x](https://evil)', body: 'b' }).markdown).toBeTruthy();
  });

  it('DingTalk retries on failure and reports definitely_failed', async () => {
    let count = 0;
    const fetchImpl = (async () => {
      count += 1;
      return { ok: false, status: 500, json: async () => ({}) } as any;
    }) as unknown as typeof fetch;
    const n = new DingTalkNotifier({ webhook: 'https://example.test/hook', fetchImpl, retries: 2 });
    const res = await n.send({ userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(res.ok).toBe(false);
    expect(res.failureClass).toBe('definitely_failed');
    expect(count).toBe(3);
  });

  it('DingTalk errcode non-zero fails', async () => {
    const fetchImpl = (async () => ({ ok: true, status: 200, json: async () => ({ errcode: 310000, errmsg: 'bad' }) } as any)) as unknown as typeof fetch;
    const n = new DingTalkNotifier({ webhook: 'https://example.test/hook', fetchImpl, retries: 0 });
    const res = await n.send({ userId: 'u1', kind: 'daily', title: 'T', body: 'B' });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('310000');
  });
});

describe('link validation', () => {
  it('accepts same-origin relative links', () => {
    expect(validateLink('/practice?question=q-1').ok).toBe(true);
    expect(validateLink('/a/b/c.html').ok).toBe(true);
  });

  it.each([
    '//evil.com', '/%2F%2Fevil.com', '/%252F%252Fevil', '/%5Cevil', '/x/../../y', '/%2e%2e%2f', 'javascript:alert(1)',
    '/a\nb', 'https://evil.com', '/a()b', '/a[b]', '/a b', '/\u00e9',
  ])('rejects %s', (link) => {
    expect(validateLink(link).ok).toBe(false);
  });
});
