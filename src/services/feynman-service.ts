import type { AppConfig } from '../config.js';
import { businessDate } from '../config.js';
import type { QuestionRepository, FeynmanRepository, AuditRepository, CheckinRepository } from '../storage/repositories.js';

export type FeynmanReviewResult = { ok: true; value: unknown } | { ok: false; status: number; error: string };

export class FeynmanService {
  constructor(
    private readonly deps: {
      submissions: FeynmanRepository;
      questions: QuestionRepository;
      checkins: CheckinRepository;
      audit: AuditRepository;
      config: AppConfig;
    },
  ) {}

  submit(input: { userId: string; questionId: string; answerText: string }): FeynmanReviewResult {
    const { questions, submissions, checkins, config } = this.deps;
    const q = questions.get(input.questionId);
    if (!q || q.status !== 'published') return { ok: false, status: 404, error: '题目不存在' };
    if (q.type !== 'feynman') return { ok: false, status: 400, error: '该题不是费曼复述题' };
    const text = (input.answerText ?? '').trim();
    if (text.length < config.feynman.minChars) return { ok: false, status: 400, error: `复述内容至少 ${config.feynman.minChars} 字` };
    if (text.length > config.feynman.maxChars) return { ok: false, status: 400, error: `复述内容最多 ${config.feynman.maxChars} 字` };
    const now = config.clock.now();
    const day = businessDate(now, config.timezone);
    const count = submissions.countByUserQuestionDay(input.userId, input.questionId, day);
    if (count >= config.feynman.maxPerQuestionPerDay) return { ok: false, status: 429, error: '该题今日复述次数已达上限' };
    const sampled = config.random() < config.feynman.reviewSampleRate;
    const id = submissions.insert({
      userId: input.userId, questionId: input.questionId, answerText: text, businessDate: day,
      sampled, status: 'pending', reviewer: null, reviewNote: null, reviewedAt: null, createdAt: now.toISOString(),
    });
    checkins.mark(input.userId, day);
    return { ok: true, value: { id, sampled, status: 'pending' } };
  }

  get(id: number): unknown {
    return this.deps.submissions.get(id);
  }

  reviewQueue(): unknown[] {
    return this.deps.submissions.reviewQueue();
  }

  review(id: number, pass: boolean, note: string | undefined, actor: string): FeynmanReviewResult {
    const { submissions, audit, config } = this.deps;
    const s = submissions.get(id);
    if (!s) return { ok: false, status: 404, error: '提交不存在' };
    if (s.status !== 'pending') return { ok: false, status: 409, error: '该提交已审核' };
    const status = pass ? 'approved' : 'rejected';
    const now = config.clock.now().toISOString();
    submissions.review(id, status, actor, note ?? null, now);
    audit.append(actor, 'feynman.review', String(id), { pass, userId: s.userId }, now);
    return { ok: true, value: { id, status, reviewer: actor, note: note ?? null } };
  }

  stats(userId: string): { total: number; sampled: number; approved: number; rejected: number; pendingSample: number } {
    const list = this.deps.submissions.byUser(userId);
    return {
      total: list.length,
      sampled: list.filter((s) => s.sampled).length,
      approved: list.filter((s) => s.status === 'approved').length,
      rejected: list.filter((s) => s.status === 'rejected').length,
      pendingSample: list.filter((s) => s.sampled && s.status === 'pending').length,
    };
  }
}
