import type { AppConfig } from '../config.js';
import type { FeedbackRepository, QuestionRepository, AuditRepository } from '../storage/repositories.js';

export const FEEDBACK_REASONS = ['ambiguous', 'wrong_answer', 'outdated', 'typo', 'other'] as const;
export const RESOLVE_ACTIONS = ['retire', 'revise', 'dismiss'] as const;
const MAX_TEXT = 500;
const MAX_PER_24H = 3;

export type FeedbackResult<T = unknown> = { ok: true; value: T } | { ok: false; status: number; error: string };

export interface FeedbackQueueItem {
  question_id: string;
  open_count: number;
  reasons: Record<string, number>;
  recent_at: string;
  feedback: { id: number; reason: string; comment: string | null; created_at: string; resolved_by?: string | null }[];
}

export class FeedbackService {
  constructor(
    private readonly deps: {
      feedback: FeedbackRepository;
      questions: QuestionRepository;
      audit: AuditRepository;
      config: AppConfig;
    },
  ) {}

  submit(input: { questionId: string; userId: string; reason: string; comment?: string }): FeedbackResult<FeedbackRecord> {
    const { feedback, questions, config } = this.deps;
    const q = questions.get(input.questionId);
    if (!q || q.status !== 'published') return { ok: false, status: 404, error: '题目不存在' };
    if (!(FEEDBACK_REASONS as readonly string[]).includes(input.reason)) {
      return { ok: false, status: 400, error: 'reason 非法' };
    }
    const comment = input.comment === undefined ? null : String(input.comment);
    if (comment !== null && comment.length > MAX_TEXT) return { ok: false, status: 400, error: `comment 最多 ${MAX_TEXT} 字` };
    const now = config.clock.now();
    const nowIso = now.toISOString();
    // 幂等：同用户同题已有 open 反馈 → 返回已有
    const existing = feedback.findOpen(input.questionId, input.userId);
    if (existing) return { ok: true, value: existing };
    // 限流：24h 内该用户该题反馈总数 >= 3 → 429；全局每用户 24h <= 20
    const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
    if (feedback.countByUserQuestionSince(input.questionId, input.userId, since) >= MAX_PER_24H) {
      return { ok: false, status: 429, error: '该题 24 小时内反馈次数已达上限' };
    }
    if (feedback.countByUserSince(input.userId, since) >= 20) {
      return { ok: false, status: 429, error: '24 小时内总反馈次数已达上限' };
    }
    const id = feedback.insert({ questionId: input.questionId, userId: input.userId, reason: input.reason, comment, createdAt: nowIso });
    if (id === null) {
      const again = feedback.findOpen(input.questionId, input.userId);
      if (again) return { ok: true, value: again };
      return { ok: false, status: 409, error: '反馈冲突' };
    }
    this.deps.audit.append(input.userId, 'question.feedback.create', input.questionId, { reason: input.reason }, nowIso);
    return { ok: true, value: feedback.get(id)! };
  }

  queueCount(status: string): number {
    return this.deps.feedback.countByStatus(status);
  }

  queue(status: string, isAdmin: boolean, limit = 500, offset = 0): FeedbackResult<FeedbackQueueItem[]> {
    if (status !== 'open' && status !== 'resolved') return { ok: false, status: 400, error: 'status 非法' };
    const rows = this.deps.feedback.queue(status, limit, offset);
    const byQ = new Map<string, FeedbackQueueItem>();
    for (const r of rows) {
      const item = byQ.get(r.questionId) ?? { question_id: r.questionId, open_count: 0, reasons: {}, recent_at: r.createdAt, feedback: [] };
      if (r.status === 'open') item.open_count += 1;
      item.reasons[r.reason] = (item.reasons[r.reason] ?? 0) + 1;
      if (r.createdAt > item.recent_at) item.recent_at = r.createdAt;
      const entry: FeedbackQueueItem['feedback'][number] = { id: r.id, reason: r.reason, comment: r.comment, created_at: r.createdAt };
      if (isAdmin) entry.resolved_by = r.resolvedBy;
      item.feedback.push(entry);
      byQ.set(r.questionId, item);
    }
    return { ok: true, value: [...byQ.values()].sort((a, b) => b.recent_at.localeCompare(a.recent_at)) };
  }

  resolve(questionId: string, action: string, note: string | undefined, actor: string): FeedbackResult<unknown> {
    const { feedback, questions, audit, config } = this.deps;
    const q = questions.get(questionId);
    if (!q) return { ok: false, status: 404, error: '题目不存在' };
    const open = feedback.openByQuestion(questionId);
    if (open.length === 0) return { ok: false, status: 404, error: '没有待处理的反馈' };
    if (!(RESOLVE_ACTIONS as readonly string[]).includes(action)) return { ok: false, status: 400, error: 'action 非法' };
    const noteText = note === undefined ? null : String(note);
    if (noteText !== null && noteText.length > MAX_TEXT) return { ok: false, status: 400, error: `note 最多 ${MAX_TEXT} 字` };
    if ((action === 'retire' || action === 'revise') && q.status !== 'published') {
      return { ok: false, status: 409, error: '仅已发布题目可退役/修订' };
    }
    const nowIso = config.clock.now().toISOString();
    const n = feedback.transaction(() => {
      if (action === 'retire' || action === 'revise') questions.setStatus(questionId, 'retired', actor, nowIso);
      const changed = feedback.resolveAllOpen(questionId, action, noteText, actor, nowIso);
      audit.append(actor, 'question.feedback.resolve', questionId, { action, note: noteText, resolved: changed }, nowIso);
      return changed;
    });
    return { ok: true, value: { question_id: questionId, action, resolved: n, status: action === 'dismiss' ? q.status : 'retired' } };
  }
}

import type { FeedbackRecord } from '../storage/repositories.js';
