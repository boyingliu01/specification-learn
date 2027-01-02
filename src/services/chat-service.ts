// @no-test-required: covered by test/chat.test.ts integration and unit cases
import type { AppConfig } from '../config.js';
import type { Question } from '../domain/question.js';
import { grade } from '../domain/question.js';
import type { Notifier } from '../notifier/types.js';
import {
  chatHelpText, formatAnswerValue, parseChatAnswer, parseChatCommand, renderQuestionBody,
  type ChatCommand, type ChatInboundMessage,
} from '../notifier/chat-format.js';
import type {
  AuditRepository, QuestionRepository, RecheckGradeRepository, RecheckRepository, UserRepository,
} from '../storage/repositories.js';
import type { ChatInboundEventRepository, ChatSessionRepository } from '../storage/chat-repositories.js';
import type { PracticeService } from './practice-service.js';
import type { RecheckGradingService } from './recheck-grading.js';
import type { UserService } from './user-service.js';

const DAILY_SESSION_TTL_MS = 24 * 3600 * 1000;
const RECHECK_SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

export interface ChatSessionState {
  mode: 'daily' | 'recheck';
  questionId?: string;
  lastQuestionId?: string;
  recheckTaskId?: number;
  questionIds?: string[];
  index?: number;
  answers?: { question_id: string; answer: string | string[] }[];
}

export interface ChatServiceDeps {
  config: AppConfig;
  questions: QuestionRepository;
  practice: PracticeService;
  rechecks: RecheckRepository;
  recheckGrading: RecheckGradingService;
  recheckGrades: RecheckGradeRepository;
  sessions: ChatSessionRepository;
  events: ChatInboundEventRepository;
  users: UserRepository;
  userService: UserService;
  notifier: Notifier;
  audit: AuditRepository;
  resolveUnionId?: (staffUserId: string) => Promise<string | undefined>;
}

interface DailyAttemptValue {
  correct: boolean;
  answer: string | string[];
  explanation: string;
  source: string;
  source_url?: string | null;
  memory?: { due_at?: string; interval_days?: number };
}

interface RecheckResultValue {
  total: number;
  judgeable: number;
  correct: number;
  passed: boolean;
  drawStatus: string;
}

function renderDailyFeedback(q: Question, value: DailyAttemptValue): string {
  const source = value.source || q.source;
  const sourceUrl = value.source_url ?? q.sourceUrl;
  const verdict = value.correct ? '✅ 答对了！' : `❌ 答错了。正确答案：${formatAnswerValue(value.answer)}`;
  const lines = [verdict, `解析：${value.explanation}`, `依据规范：${source}${sourceUrl ? `\n规范原文：${sourceUrl}` : ''}`];
  const due = value.memory?.due_at;
  if (due) lines.push(`下次复习：${due.slice(0, 10)}（间隔 ${value.memory?.interval_days ?? 0} 天）`);
  lines.push('回复「下一题」继续，回复「出处」查看规范。');
  return lines.join('\n');
}

function renderRecheckSummary(
  ids: string[],
  answers: { question_id: string; answer: string | string[] }[],
  result: RecheckResultValue,
  questions: QuestionRepository,
): string {
  const byId = new Map(answers.map((a) => [a.question_id, a.answer]));
  const wrongLines: string[] = [];
  for (const id of ids) {
    const q = questions.get(id);
    if (!q) continue;
    const answer = byId.get(id);
    if (answer !== undefined && grade(q, answer)) continue;
    wrongLines.push(`- ${q.prompt.slice(0, 60)}（正确答案：${formatAnswerValue(q.answer)}）`);
  }
  const lines = [`抽考完成：答对 ${result.correct}/${result.judgeable}，${result.passed ? '通过 ✅' : '未通过 ❌'}`];
  if (wrongLines.length > 0) lines.push('', '错题回顾：', ...wrongLines);
  lines.push('', '回复「今日一练」继续学习，回复「我的进度」查看进度。');
  return lines.join('\n');
}

export class ChatService {
  private readonly userQueues = new Map<string, Promise<void>>();

  constructor(private readonly deps: ChatServiceDeps) {}

  startDaily(userId: string, questionId: string): void {
    this.saveSession(userId, { mode: 'daily', questionId }, DAILY_SESSION_TTL_MS);
  }

  startRecheck(userId: string, taskId: number, questionIds: string[]): void {
    this.saveSession(userId, {
      mode: 'recheck', recheckTaskId: taskId, questionIds, index: 0, answers: [],
    }, RECHECK_SESSION_TTL_MS);
  }

  async handleInbound(msg: ChatInboundMessage): Promise<void> {
    const now = this.nowIso();
    if (!this.deps.events.claim(msg.messageId, msg.staffUserId, now)) return;
    const userId = await this.resolveUser(msg.staffUserId);
    if (!userId) {
      this.deps.events.setStatus(msg.messageId, 'ignored');
      return;
    }
    this.deps.audit.append('chat', 'chat.inbound', userId, { messageId: msg.messageId }, now);
    try {
      await this.serialize(userId, () => this.processMessage(userId, msg.text));
      this.deps.events.setStatus(msg.messageId, 'done');
    } catch (e) {
      this.deps.events.setStatus(msg.messageId, 'failed');
      this.deps.audit.append('chat', 'chat.error', userId, { messageId: msg.messageId, error: (e as Error).message }, this.nowIso());
      await this.reply(userId, '处理消息时出错，请稍后重试。');
    }
  }

  private serialize(userId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.userQueues.get(userId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(task);
    this.userQueues.set(userId, current.catch(() => undefined));
    return current;
  }

  private async resolveUser(staffUserId: string): Promise<string | undefined> {
    let userId = this.deps.users.findByDingtalkUserId(staffUserId);
    if (!userId && this.deps.resolveUnionId) {
      const unionId = await this.deps.resolveUnionId(staffUserId);
      if (unionId) userId = unionId;
    }
    if (!userId) return undefined;
    if (!this.deps.users.get(userId)) {
      const reg = this.deps.userService.register({ unionId: userId, userId, role: 'learner' });
      if (!reg.ok) return undefined;
    }
    this.deps.users.setDingtalkUserId(userId, staffUserId);
    const eff = this.deps.userService.effectiveRole(userId, 'learner');
    if (!eff.ok) {
      await this.reply(userId, `当前账号不可用（${eff.error}），请联系管理员。`);
      return undefined;
    }
    return userId;
  }

  private async processMessage(userId: string, raw: string): Promise<void> {
    const text = raw.trim();
    if (!text) return;
    const command = parseChatCommand(text);
    if (command) {
      await this.handleCommand(userId, command);
      return;
    }
    const session = this.loadSession(userId);
    if (!session) {
      await this.reply(userId, '当前没有正在作答的题目。回复「今日一练」开始学习，回复「抽考」开始抽考，回复「帮助」查看命令。');
      return;
    }
    if (session.mode === 'recheck') await this.handleRecheckAnswer(userId, session, text);
    else await this.handleDailyAnswer(userId, session, text);
  }

  private async handleCommand(userId: string, command: ChatCommand): Promise<void> {
    if (command === 'help') return this.reply(userId, chatHelpText());
    if (command === 'daily' || command === 'next') return this.startDailyForUser(userId);
    if (command === 'skip') return this.skip(userId);
    if (command === 'recheck') return this.startRecheckForUser(userId);
    if (command === 'resume') return this.resume(userId);
    if (command === 'source') return this.sendSource(userId);
    if (command === 'progress') return this.sendProgress(userId);
    return this.quit(userId);
  }

  private async startDailyForUser(userId: string): Promise<void> {
    const today = this.deps.practice.today(userId, 1);
    const first = today.questions[0];
    const q = first ? this.deps.questions.get(first.id) : undefined;
    if (!q) {
      await this.reply(userId, '今天没有待学习的题目了。');
      return;
    }
    this.saveSession(userId, { mode: 'daily', questionId: q.id }, DAILY_SESSION_TTL_MS);
    const title = q.mustKnow ? '每日一练 · 必考' : '每日一练';
    await this.sendQuestion(userId, q, { prefix: `【${title}】` }, title);
  }

  private async startRecheckForUser(userId: string): Promise<void> {
    const existing = this.loadSession(userId);
    if (existing?.mode === 'recheck') {
      await this.sendRecheckQuestion(userId, existing);
      return;
    }
    const tasks = this.deps.rechecks.byUser(userId);
    const task = tasks.find((t) => this.deps.recheckGrades.byTask(t.id, userId).length < t.questionIds.length);
    if (!task) {
      await this.reply(userId, '暂无待完成的抽考任务，请等待管理员安排。');
      return;
    }
    const state: ChatSessionState = {
      mode: 'recheck', recheckTaskId: task.id, questionIds: task.questionIds, index: 0, answers: [],
    };
    this.saveSession(userId, state, RECHECK_SESSION_TTL_MS);
    await this.sendRecheckQuestion(userId, state);
  }

  private async resume(userId: string): Promise<void> {
    const session = this.loadSession(userId);
    if (!session) return this.startDailyForUser(userId);
    if (session.mode === 'recheck') return this.sendRecheckQuestion(userId, session);
    if (session.questionId) {
      const q = this.deps.questions.get(session.questionId);
      if (q) return this.sendQuestion(userId, q, { prefix: '【当前题目】' });
    }
    return this.startDailyForUser(userId);
  }

  private async skip(userId: string): Promise<void> {
    const session = this.loadSession(userId);
    if (session?.mode === 'recheck') {
      await this.reply(userId, '抽考进行中不能跳过；回复「退出」可结束本次抽考，稍后回复「抽考」继续。');
      return;
    }
    this.clearSession(userId);
    await this.reply(userId, '已跳过当前题目。回复「今日一练」开始下一题。');
  }

  private async quit(userId: string): Promise<void> {
    this.clearSession(userId);
    await this.reply(userId, '已退出当前练习。回复「今日一练」或「抽考」重新开始。');
  }

  private async sendSource(userId: string): Promise<void> {
    const q = this.currentQuestion(this.loadSession(userId));
    if (!q) {
      await this.reply(userId, '当前没有可查看的题目。');
      return;
    }
    await this.reply(userId, `依据规范：${q.source}${q.sourceUrl ? `\n规范原文：${q.sourceUrl}` : '\n（该题暂未配置规范链接）'}`);
  }

  private async sendProgress(userId: string): Promise<void> {
    const progress = this.deps.practice.quickProgress(userId);
    await this.reply(userId, `连续打卡 ${progress.streakDays} 天，待复习 ${progress.dueCount} 题。\n回复「今日一练」继续学习。`);
  }

  private currentQuestion(session: ChatSessionState | undefined): Question | undefined {
    if (!session) return undefined;
    if (session.mode === 'recheck') {
      const ids = session.questionIds ?? [];
      const id = ids[session.index ?? 0];
      return id ? this.deps.questions.get(id) : undefined;
    }
    const id = session.questionId ?? session.lastQuestionId;
    return id ? this.deps.questions.get(id) : undefined;
  }

  private async sendRecheckQuestion(userId: string, state: ChatSessionState): Promise<void> {
    const ids = state.questionIds ?? [];
    const index = state.index ?? 0;
    const id = ids[index];
    const q = id ? this.deps.questions.get(id) : undefined;
    if (!q || q.status !== 'published') {
      await this.reply(userId, '抽考题目不存在或已下架。');
      return;
    }
    await this.sendQuestion(userId, q, { prefix: `【规范抽考 第 ${index + 1}/${ids.length} 题】`, allowSkip: false }, '规范抽考');
  }

  private async sendQuestion(
    userId: string,
    q: Question,
    opts: { prefix?: string; allowSkip?: boolean },
    title = '规范学习助手',
  ): Promise<void> {
    await this.reply(userId, renderQuestionBody(q, opts), title);
  }

  private async handleDailyAnswer(userId: string, session: ChatSessionState, text: string): Promise<void> {
    const q = session.questionId ? this.deps.questions.get(session.questionId) : undefined;
    if (!q || q.status !== 'published') {
      this.clearSession(userId);
      await this.reply(userId, '当前没有待作答的题目，回复「下一题」继续。');
      return;
    }
    const parsed = parseChatAnswer(q, text);
    if (!parsed.ok) {
      await this.reply(userId, parsed.error);
      return;
    }
    const result = this.deps.practice.attempt({
      userId, questionId: q.id, answer: parsed.answer, source: 'chat',
      limit: this.deps.config.limits.maxAnswersPerQuestionPerDay,
    });
    if (!result.ok) {
      await this.reply(userId, `作答失败：${result.error}`);
      return;
    }
    this.saveSession(userId, { mode: 'daily', lastQuestionId: q.id }, DAILY_SESSION_TTL_MS);
    this.deps.audit.append('chat', 'chat.answer', userId, { questionId: q.id, correct: Boolean((result.value as { correct?: boolean }).correct) }, this.nowIso());
    await this.reply(userId, renderDailyFeedback(q, result.value as unknown as DailyAttemptValue));
  }

  private recheckQuestion(session: ChatSessionState): Question | undefined {
    const ids = session.questionIds ?? [];
    const q = this.deps.questions.get(ids[session.index ?? 0] ?? '');
    return q && q.status === 'published' ? q : undefined;
  }

  private async submitRecheck(
    userId: string, ids: string[], answers: { question_id: string; answer: string | string[] }[], taskId: number,
  ): Promise<void> {
    const result = this.deps.recheckGrading.gradeAttempt(taskId, userId, answers);
    if (!result.ok) {
      await this.reply(userId, `抽考提交失败：${result.error}`);
      return;
    }
    await this.reply(userId, renderRecheckSummary(ids, answers, result.value, this.deps.questions));
  }

  private async handleRecheckAnswer(userId: string, session: ChatSessionState, text: string): Promise<void> {
    const ids = session.questionIds ?? [];
    const q = this.recheckQuestion(session);
    if (!q) {
      this.clearSession(userId);
      await this.reply(userId, '抽考题目不存在或已下架，本次抽考已结束。');
      return;
    }
    const parsed = parseChatAnswer(q, text);
    if (!parsed.ok) {
      await this.reply(userId, parsed.error);
      return;
    }
    const answers = [...(session.answers ?? []), { question_id: q.id, answer: parsed.answer }];
    const index = session.index ?? 0;
    if (index + 1 < ids.length) {
      const next: ChatSessionState = { ...session, index: index + 1, answers };
      this.saveSession(userId, next, RECHECK_SESSION_TTL_MS);
      await this.reply(userId, '已记录。');
      await this.sendRecheckQuestion(userId, next);
      return;
    }
    this.clearSession(userId);
    await this.submitRecheck(userId, ids, answers, session.recheckTaskId ?? 0);
  }

  private loadSession(userId: string): ChatSessionState | undefined {
    const record = this.deps.sessions.get(userId);
    if (!record) return undefined;
    if (new Date(record.expiresAt).getTime() <= this.deps.config.clock.now().getTime()) {
      this.deps.sessions.delete(userId);
      return undefined;
    }
    return record.state as ChatSessionState;
  }

  private saveSession(userId: string, state: ChatSessionState, ttlMs: number): void {
    const now = this.deps.config.clock.now();
    this.deps.sessions.save(userId, state, now.toISOString(), new Date(now.getTime() + ttlMs).toISOString());
  }

  private clearSession(userId: string): void {
    this.deps.sessions.delete(userId);
  }

  private nowIso(): string {
    return this.deps.config.clock.now().toISOString();
  }

  private async reply(userId: string, body: string, title = '规范学习助手'): Promise<void> {
    const result = await this.deps.notifier.send({ userId, kind: 'system', title, body });
    if (!result.ok) {
      this.deps.audit.append('chat', 'chat.reply.failed', userId, { error: result.error ?? 'unknown' }, this.nowIso());
    }
  }
}
