import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';
import { LogNotifier } from '../src/notifier/log-notifier.js';
import { parseChatAnswer, parseChatCommand } from '../src/notifier/chat-format.js';
import { parseDingTalkBotFrame } from '../src/notifier/dingtalk-stream.js';

function sentMessages(ctx: TestCtx): { title: string; body: string }[] {
  return (ctx.notifier as LogNotifier).sent().map((m) => ({ title: m.title, body: m.body }));
}

describe('DingTalk chat channel', () => {
  let ctx: TestCtx;
  beforeEach(() => { ctx = setupTestApp('2026-12-29T01:00:00.000Z'); });
  afterEach(async () => { await ctx.close(); });

  it('answers a daily question from chat, dedupes msgId, and supports 出处', async () => {
    await seedPublished(ctx, {
      id: 'java-1', prompt: 'Java 单选题', options: ['A: 错', 'B: 对'], answer: 'B',
      source: '《Java语言编码规范》JAVA-0015', source_url: 'https://example.com/java#15',
    });
    ctx.db.prepare("INSERT INTO users (user_id, union_id, role, status, created_at, updated_at, dingtalk_userid) VALUES ('u1','u1','learner','active','t','t','staff-1')").run();
    ctx.chat.startDaily('u1', 'java-1');

    await ctx.chat.handleInbound({ messageId: 'm1', staffUserId: 'staff-1', text: 'B: 对' });
    expect(sentMessages(ctx)).toHaveLength(1);
    expect(sentMessages(ctx)[0]!.body).toContain('答对了');
    expect(sentMessages(ctx)[0]!.body).toContain('https://example.com/java#15');

    await ctx.chat.handleInbound({ messageId: 'm1', staffUserId: 'staff-1', text: 'B: 对' });
    expect(sentMessages(ctx)).toHaveLength(1);

    await ctx.chat.handleInbound({ messageId: 'm2', staffUserId: 'staff-1', text: '出处' });
    expect(sentMessages(ctx)).toHaveLength(2);
    expect(sentMessages(ctx)[1]!.body).toContain('依据规范：《Java语言编码规范》JAVA-0015');
  });

  it('scheduler daily push creates a chat session and instruction text', async () => {
    await seedPublished(ctx, { id: 'java-2', prompt: '每日推送题', must_know: true });
    ctx.db.prepare("INSERT INTO users (user_id, union_id, role, status, created_at, updated_at, dingtalk_userid) VALUES ('u1','u1','learner','active','t','t','staff-1')").run();
    await inject(ctx, { method: 'PUT', url: '/api/users/u1/preferences', user: 'u1', role: 'learner', body: { push_enabled: true, push_time: '00:00' } });
    const run = await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'daily' } });
    expect(run.json().result.sent).toBe(1);
    const session = ctx.db.prepare("SELECT state_json FROM chat_session WHERE user_id = 'u1'").get() as { state_json: string };
    expect(JSON.parse(session.state_json).questionId).toBe('java-2');
    const row = ctx.db.prepare("SELECT payload_json FROM notification_log WHERE kind='daily' AND status='sent'").get() as { payload_json: string };
    expect(row.payload_json).toContain('请直接回复选项字母');
  });

  it('runs a full recheck conversation and grades it', async () => {
    for (const id of ['rc-1', 'rc-2', 'rc-3']) await seedPublished(ctx, { id, must_know: true, answer: 'B' });
    ctx.db.prepare("INSERT INTO users (user_id, union_id, role, status, created_at, updated_at, dingtalk_userid) VALUES ('u1','u1','learner','active','t','t','staff-1')").run();
    const sched = await inject(ctx, { method: 'POST', url: '/api/recheck/schedule', user: 'admin', role: 'admin', body: { user_ids: ['u1'], ratio: 1 } });
    expect(sched.statusCode).toBe(201);
    await inject(ctx, { method: 'POST', url: '/api/scheduler/run', user: 'admin', role: 'admin', body: { task: 'recheck' } });
    const session = ctx.db.prepare("SELECT state_json FROM chat_session WHERE user_id = 'u1'").get() as { state_json: string };
    expect(JSON.parse(session.state_json).mode).toBe('recheck');

    for (const messageId of ['r1', 'r2', 'r3']) {
      await ctx.chat.handleInbound({ messageId, staffUserId: 'staff-1', text: 'B' });
    }
    const messages = sentMessages(ctx);
    const last = messages[messages.length - 1]!;
    expect(last.body).toContain('抽考完成');
    expect(last.body).toContain('通过');
    const draw = ctx.db.prepare("SELECT status FROM exam_draw WHERE user_id = 'u1'").get() as { status: string };
    expect(draw.status).toBe('completed');
  });

  it('parses chat answers and commands for all supported types', () => {
    const single = { type: 'single', options: ['A: 甲', 'B: 乙'], answer: 'B' } as never;
    expect(parseChatAnswer(single, 'b')).toEqual({ ok: true, answer: 'B' });
    expect(parseChatAnswer(single, 'B: 乙')).toEqual({ ok: true, answer: 'B: 乙' });
    const multi = { type: 'multi', options: ['A: 甲', 'B: 乙', 'C: 丙'], answer: ['A', 'C'] } as never;
    expect(parseChatAnswer(multi, 'A,C')).toEqual({ ok: true, answer: ['A', 'C'] });
    const tf = { type: 'truefalse', options: ['正确', '错误'], answer: '错误' } as never;
    expect(parseChatAnswer(tf, '错')).toEqual({ ok: true, answer: '错误' });
    const ordering = { type: 'ordering', items: ['a', 'b', 'c'], answer: ['a', 'b', 'c'] } as never;
    expect(parseChatAnswer(ordering, '2,1,3')).toEqual({ ok: true, answer: ['b', 'a', 'c'] });
    expect(parseChatAnswer(ordering, 'abc').ok).toBe(false);
    expect(parseChatCommand('今日一练')).toBe('daily');
    expect(parseChatCommand('继续抽考')).toBe('recheck');
    expect(parseChatCommand('出处')).toBe('source');
    expect(parseChatCommand('B')).toBeNull();
  });

  it('parses a DingTalk bot callback frame', () => {
    const msg = parseDingTalkBotFrame({
      headers: { messageId: 'm-1', topic: '/v1.0/im/bot/messages/get' },
      data: JSON.stringify({ senderStaffId: 'staff-1', text: { content: ' 今日一练 ' } }),
    });
    expect(msg).toEqual({ messageId: 'm-1', staffUserId: 'staff-1', text: '今日一练' });
    expect(parseDingTalkBotFrame({ headers: { messageId: 'm-2' }, data: 'not-json' })).toBeUndefined();
  });
});
