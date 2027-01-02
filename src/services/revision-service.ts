import type { Question } from '../domain/question.js';
import { validateQuestionInput } from '../domain/question.js';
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
    const root = this.deps.revisions.rootOf(q.id) ?? q.id;
    this.deps.revisions.add(q.id, q.version, q, actor, at, root, q.id);
  }

  lineage(questionId: string): { root_id: string; versions: { question_id: string; version: number; status: string; created_at: string }[] } | null {
    const root = this.deps.revisions.rootOf(questionId);
    if (root === null) return null;
    const { questions } = this.deps;
    const members: { question_id: string; version: number; status: string; created_at: string }[] = [];
    const rootQ = questions.get(root);
    if (rootQ) members.push({ question_id: rootQ.id, version: rootQ.version, status: rootQ.status, created_at: rootQ.createdAt });
    for (const r of this.deps.revisions.byRoot(root)) {
      const q = questions.get(r.questionId);
      if (q) members.push({ question_id: q.id, version: q.version, status: q.status, created_at: q.createdAt });
    }
    const seen = new Set<string>();
    return { root_id: root, versions: members.filter((m) => (seen.has(m.question_id) ? false : (seen.add(m.question_id), true))).sort((a, b) => a.version - b.version) };
  }

  revisionsByRoot(rootId: string): unknown[] {
    return this.deps.revisions.byRoot(rootId).map((r) => ({
      id: r.id, question_id: r.questionId, version: r.version, actor: r.actor, created_at: r.createdAt, root_id: r.rootId, parent_id: r.parentId,
    }));
  }

  /** Publish a revision-backed new version and retire the other published versions of the same root. */
  publishRevision(questionId: string, actor: string): { ok: true; value: { published: string; retired: string[] } } | { ok: false; status: number; error: string } {
    const { db, questions, revisions, audit, clock } = this.deps;
    const q0 = questions.get(questionId);
    if (!q0) return { ok: false, status: 404, error: '题目不存在' };
    const now = clock.now().toISOString();
    return db.transaction(() => {
      const revs = revisions.byQuestion(questionId);
      const newRevs = revs.filter((r) => r.rootId && r.rootId !== questionId);
      if (newRevs.length === 0) return { ok: false as const, status: 409, error: 'not_a_revision' };
      const root = newRevs[0]!.rootId!;
      const q = questions.get(questionId);
      if (!q) return { ok: false as const, status: 404, error: '题目不存在' };
      if (q.status !== 'draft' && q.status !== 'review') return { ok: false as const, status: 409, error: '仅 draft/review 版本可发布' };
      const retired: string[] = [];
      const memberIds = new Set<string>([root]);
      for (const r of revisions.byRoot(root)) memberIds.add(r.questionId);
      for (const id of memberIds) {
        if (id === questionId) continue;
        const other = questions.get(id);
        if (other && other.status === 'published') {
          questions.setStatus(id, 'retired', actor, now);
          retired.push(id);
          audit.append(actor, 'question.retire', id, { root_id: root, reason: 'superseded_by', by: questionId }, now);
        }
      }
      questions.setStatus(questionId, 'published', actor, now);
      audit.append(actor, 'question.publish_revision', questionId, { root_id: root, retired }, now);
      return { ok: true as const, value: { published: questionId, retired } };
    })();
  }

  list(questionId: string): unknown[] {
    return this.deps.revisions.byQuestion(questionId).map((r) => ({
      id: r.id, question_id: r.questionId, version: r.version, actor: r.actor, created_at: r.createdAt,
      root_id: r.rootId, parent_id: r.parentId,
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
        ...(normalizePatchAliases(patch) as Partial<Question>),
        id: newId,
        status: 'draft',
        version: original.version + 1,
        reviewedBy: null,
        createdAt: now,
        updatedAt: now,
      };
      // validate the copy through the same input validator (map to snake_case import keys)
      const validated = validateQuestionInput(toImportInput(merged));
      if (!validated.ok) return { ok: false as const, status: 400, error: validated.error };
      const newQuestion: Question = { ...validated.value, status: 'draft', version: original.version + 1, reviewedBy: null, createdAt: now, updatedAt: now };
      questions.insert(newQuestion);
      const rootId = revisions.rootOf(questionId) ?? questionId;
      const revId = revisions.add(newId, newQuestion.version, newQuestion, actor, now, rootId, questionId);
      audit.append(actor, 'question.revise', newId, { source: questionId, version: newQuestion.version, root_id: rootId }, now);
      return { ok: true as const, value: { question: newQuestion, revision: { version: newQuestion.version, id: revId } } };
    }))();
    return result;
  }
}

const REVISION_PATCH_ALIASES: Record<string, string> = {
  source_url: 'sourceUrl',
  must_know: 'mustKnow',
  time_limit_sec: 'timeLimitSec',
};

function normalizePatchAliases(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  for (const [from, to] of Object.entries(REVISION_PATCH_ALIASES)) {
    if (out[to] === undefined && out[from] !== undefined) out[to] = out[from];
  }
  return out;
}

function toImportInput(q: Question): Record<string, unknown> {
  return {
    id: q.id, type: q.type, dimension: q.dimension, difficulty: q.difficulty,
    prompt: q.prompt, answer: q.answer, explanation: q.explanation, source: q.source,
    source_url: q.sourceUrl ?? undefined,
    options: q.options ?? undefined, tags: q.tags, must_know: q.mustKnow,
    items: q.items ?? undefined, rubric: q.rubric ?? undefined,
    time_limit_sec: q.timeLimitSec ?? undefined,
  };
}
