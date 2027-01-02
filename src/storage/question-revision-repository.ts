// @no-test-required: extracted repository class exercised by existing API integration tests (test/*.test.ts)
import type { Db } from './db.js';

export interface QuestionRevisionRecord {
  id: number;
  questionId: string;
  version: number;
  snapshot: unknown;
  actor: string;
  createdAt: string;
  rootId: string | null;
  parentId: string | null;
}

export class QuestionRevisionRepository {
  constructor(private readonly db: Db) {}

  add(questionId: string, version: number, snapshot: unknown, actor: string, at: string, rootId: string | null = null, parentId: string | null = null): number {
    const info = this.db.prepare('INSERT INTO question_revision (question_id, version, snapshot_json, actor, created_at, root_id, parent_id) VALUES (?,?,?,?,?,?,?)').run(
      questionId, version, JSON.stringify(snapshot), actor, at, rootId, parentId,
    );
    return Number(info.lastInsertRowid);
  }

  byRoot(rootId: string): QuestionRevisionRecord[] {
    return (this.db.prepare('SELECT * FROM question_revision WHERE root_id = ? ORDER BY version, id').all(rootId) as any[]).map((r) => ({
      id: r.id, questionId: r.question_id, version: r.version, snapshot: JSON.parse(r.snapshot_json), actor: r.actor, createdAt: r.created_at,
      rootId: r.root_id ?? null, parentId: r.parent_id ?? null,
    }));
  }

  /** True when the question is a revision-backed version or the root of another revision (not just its own snapshot rows). */
  /** True when the question is a revision-backed member (a -vN version). */
  hasForQuestion(questionId: string): boolean {
    const r1 = this.db.prepare('SELECT 1 AS x FROM question_revision WHERE question_id = ? AND (root_id IS NULL OR root_id != question_id) LIMIT 1').get(questionId);
    return !!r1;
  }

  /** Root for a question: revision row's root_id, else its own id (root by default). */
  rootOf(questionId: string): string | null {
    const r = this.db.prepare('SELECT root_id FROM question_revision WHERE question_id = ? LIMIT 1').get(questionId) as { root_id?: string } | undefined;
    if (r?.root_id) return r.root_id;
    const asRoot = this.db.prepare('SELECT 1 AS x FROM question_revision WHERE root_id = ? LIMIT 1').get(questionId);
    if (asRoot) return questionId;
    return null;
  }

  byQuestion(questionId: string): QuestionRevisionRecord[] {
    return (this.db.prepare('SELECT * FROM question_revision WHERE question_id = ? ORDER BY version, id').all(questionId) as any[]).map((r) => ({
      id: r.id, questionId: r.question_id, version: r.version, snapshot: JSON.parse(r.snapshot_json), actor: r.actor, createdAt: r.created_at,
      rootId: r.root_id ?? null, parentId: r.parent_id ?? null,
    }));
  }

  latestVersion(questionId: string): number {
    const r = this.db.prepare('SELECT MAX(version) AS v FROM question_revision WHERE question_id = ?').get(questionId) as { v: number | null };
    return r.v ?? 0;
  }
}
