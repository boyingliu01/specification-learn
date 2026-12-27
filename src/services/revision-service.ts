import type { Question } from '../domain/question.js';
import { canTransition, validateQuestionInput } from '../domain/question.js';
import type { QuestionRepository, QuestionRevisionRepository, AuditRepository } from '../storage/repositories.js';
import type { Db } from '../storage/db.js';

export class RevisionService {
  constructor(
    private readonly deps: {
      db: Db;
      questions: QuestionRepository;
      revisions: QuestionRevisionRepository;
      audit: AuditRepository;
      clock: { now(): Date };
    },
  ) {}

  /** Record a content snapshot when a question is patched (non-status change). */
  recordSnapshot(q: Question, actor: string): void {
    const at = this.deps.clock.now().toISOString();
    this.deps.revisions.add(q.id, q.version, q, actor, at);
  }

  list(questionId: string): unknown[] {
    return this.deps.revisions.byQuestion(questionId).map((r) => ({
      id: r.id, question_id: r.questionId, version: r.version, actor: r.actor, created_at: r.createdAt,
      snapshot_excerpt: { prompt: (r.snapshot as { prompt?: string })?.prompt ?? '' },
    }));
  }

  /**
   * Revise a published question: copy it as a new draft with id `${id}-v${n}`
   * (first free n >= 2), applying `patch`; the original stays untouched.
   * Runs inside a transaction so concurrent revises serialize.
   */
  revise(questionId: string, patch: Record<string, unknown>, actor: string): { ok: true; value: { question: Question; revision: { version: number; id: number } } } | { ok: false; status: number; error: string } {
    const { db, questions, revisions, audit, clock } = this.deps;
    const original = questions.get(questionId);
    if (!original) return { ok: false, status: 404, error: '题目不存在' };
    if (original.status !== 'published') return { ok: false, status: 400, error: '仅已发布题目可修订' };
    const now = clock.now().toISOString();
    const result = (db.transaction(() => {
      let n = 2;
      let newId = `${questionId}-v${n}`;
      while (questions.get(newId) || revisions.byQuestion(newId).length > 0) {
        n += 1;
        newId = `${questionId}-v${n}`;
      }
      const merged: Question = {
        ...original,
        ...(patch as Partial<Question>),
        id: newId,
        status: 'draft',
        version: original.version + 1,
        reviewedBy: null,
        createdAt: now,
        updatedAt: now,
      };
      // validate the copy through the same input validator (map to snake_case import keys)
      const input: Record<string, unknown> = {
        id: merged.id, type: merged.type, dimension: merged.dimension, difficulty: merged.difficulty,
        prompt: merged.prompt, answer: merged.answer, explanation: merged.explanation, source: merged.source,
        options: merged.options ?? undefined, tags: merged.tags, must_know: merged.mustKnow,
        items: merged.items ?? undefined, rubric: merged.rubric ?? undefined,
        time_limit_sec: merged.timeLimitSec ?? undefined,
      };
      const validated = validateQuestionInput(input);
      if (!validated.ok) return { ok: false as const, status: 400, error: validated.error };
      const newQuestion: Question = { ...validated.value, status: 'draft', version: original.version + 1, reviewedBy: null, createdAt: now, updatedAt: now };
      questions.insert(newQuestion);
      const revId = revisions.add(newId, newQuestion.version, newQuestion, actor, now);
      audit.append(actor, 'question.revise', newId, { source: questionId, version: newQuestion.version }, now);
      return { ok: true as const, value: { question: newQuestion, revision: { version: newQuestion.version, id: revId } } };
    }))();
    return result;
  }
}
