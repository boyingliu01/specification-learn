import type { RecheckRepository, QuestionRepository, AuditRepository } from '../storage/repositories.js';

export class RecheckService {
  constructor(
    private readonly rechecks: RecheckRepository,
    private readonly questions: QuestionRepository,
    private readonly audit: AuditRepository,
    private readonly clock: { now(): Date },
  ) {}

  create(input: { userId: string; questionIds: string[]; scheduledAt?: string }, actor: string): { ok: true; value: unknown } | { ok: false; status: number; error: string } {
    if (!input.userId || !Array.isArray(input.questionIds) || input.questionIds.length === 0) {
      return { ok: false, status: 400, error: 'user_id 与 question_ids 必填' };
    }
    for (const id of input.questionIds) {
      const q = this.questions.get(id);
      if (!q) return { ok: false, status: 404, error: `题目不存在: ${id}` };
      if (q.status !== 'published') return { ok: false, status: 400, error: `仅已发布题目可入抽考: ${id}` };
      if (q.type === 'feynman') return { ok: false, status: 400, error: `费曼复述题不参与抽考: ${id}` };
    }
    const now = this.clock.now().toISOString();
    const id = this.rechecks.insert({
      userId: input.userId,
      scheduledAt: input.scheduledAt ?? now,
      status: 'pending',
      questionIds: input.questionIds,
      createdAt: now,
    });
    this.audit.append(actor, 'recheck.create', String(id), { userId: input.userId }, now);
    return { ok: true, value: this.rechecks.get(id) };
  }

  get(id: number): unknown {
    return this.rechecks.get(id);
  }
}
