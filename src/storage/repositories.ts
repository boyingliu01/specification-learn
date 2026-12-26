import type { Db } from './db.js';
import type { Question, QuestionStatus } from '../domain/question.js';
import type { MemoryState } from '../domain/sm2.js';

function rowToQuestion(r: any): Question {
  return {
    id: r.id,
    type: r.type,
    dimension: r.dimension,
    difficulty: r.difficulty,
    prompt: r.prompt,
    options: r.options_json ? JSON.parse(r.options_json) : null,
    answer: JSON.parse(r.answer_json),
    explanation: r.explanation,
    source: r.source,
    tags: JSON.parse(r.tags_json),
    mustKnow: !!r.must_know,
    items: r.items_json ? JSON.parse(r.items_json) : null,
    rubric: r.rubric_json ? JSON.parse(r.rubric_json) : null,
    timeLimitSec: r.time_limit_sec ?? null,
    status: r.status,
    version: r.version,
    reviewedBy: r.reviewed_by ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class QuestionRepository {
  constructor(private readonly db: Db) {}

  list(filter: { status?: string; dimension?: string; type?: string; mustKnow?: boolean } = {}): Question[] {
    const where: string[] = [];
    const params: any[] = [];
    if (filter.status) { where.push('status = ?'); params.push(filter.status); }
    if (filter.dimension) { where.push('dimension = ?'); params.push(filter.dimension); }
    if (filter.type) { where.push('type = ?'); params.push(filter.type); }
    if (filter.mustKnow !== undefined) { where.push('must_know = ?'); params.push(filter.mustKnow ? 1 : 0); }
    const sql = `SELECT * FROM question ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at, id`;
    return (this.db.prepare(sql).all(...params) as any[]).map(rowToQuestion);
  }

  get(id: string): Question | undefined {
    const r = this.db.prepare('SELECT * FROM question WHERE id = ?').get(id);
    return r ? rowToQuestion(r) : undefined;
  }

  insert(q: Question): void {
    this.db.prepare(`INSERT INTO question (id,type,dimension,difficulty,prompt,options_json,answer_json,explanation,source,tags_json,must_know,items_json,rubric_json,time_limit_sec,status,version,reviewed_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      q.id, q.type, q.dimension, q.difficulty, q.prompt,
      q.options ? JSON.stringify(q.options) : null, JSON.stringify(q.answer), q.explanation, q.source,
      JSON.stringify(q.tags), q.mustKnow ? 1 : 0,
      q.items ? JSON.stringify(q.items) : null, q.rubric ? JSON.stringify(q.rubric) : null, q.timeLimitSec,
      q.status, q.version, q.reviewedBy, q.createdAt, q.updatedAt,
    );
  }

  update(q: Question): void {
    this.db.prepare(`UPDATE question SET type=?, dimension=?, difficulty=?, prompt=?, options_json=?, answer_json=?, explanation=?, source=?, tags_json=?, must_know=?, items_json=?, rubric_json=?, time_limit_sec=?, status=?, version=?, reviewed_by=?, updated_at=? WHERE id=?`).run(
      q.type, q.dimension, q.difficulty, q.prompt,
      q.options ? JSON.stringify(q.options) : null, JSON.stringify(q.answer), q.explanation, q.source,
      JSON.stringify(q.tags), q.mustKnow ? 1 : 0,
      q.items ? JSON.stringify(q.items) : null, q.rubric ? JSON.stringify(q.rubric) : null, q.timeLimitSec,
      q.status, q.version, q.reviewedBy, q.updatedAt, q.id,
    );
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM question WHERE id = ?').run(id);
  }

  setStatus(id: string, status: QuestionStatus, reviewedBy: string | null, updatedAt: string): void {
    this.db.prepare('UPDATE question SET status=?, reviewed_by=?, updated_at=? WHERE id=?').run(status, reviewedBy, updatedAt, id);
  }
}

export interface AttemptRecord {
  id: number;
  userId: string;
  questionId: string;
  correct: boolean;
  answer: string;
  latencyMs: number;
  source: string;
  createdAt: string;
}

export class AttemptRepository {
  constructor(private readonly db: Db) {}

  insert(a: Omit<AttemptRecord, 'id'>): number {
    const info = this.db.prepare('INSERT INTO attempt (user_id,question_id,correct,answer,latency_ms,source,created_at) VALUES (?,?,?,?,?,?,?)').run(
      a.userId, a.questionId, a.correct ? 1 : 0, a.answer, a.latencyMs, a.source, a.createdAt,
    );
    return Number(info.lastInsertRowid);
  }

  all(): AttemptRecord[] {
    return (this.db.prepare('SELECT * FROM attempt ORDER BY created_at, id').all() as any[]).map((r) => ({
      id: r.id, userId: r.user_id, questionId: r.question_id, correct: !!r.correct,
      answer: r.answer, latencyMs: r.latency_ms, source: r.source, createdAt: r.created_at,
    }));
  }

  byUser(userId: string): AttemptRecord[] {
    return (this.db.prepare('SELECT * FROM attempt WHERE user_id = ? ORDER BY created_at, id').all(userId) as any[]).map((r) => ({
      id: r.id, userId: r.user_id, questionId: r.question_id, correct: !!r.correct,
      answer: r.answer, latencyMs: r.latency_ms, source: r.source, createdAt: r.created_at,
    }));
  }

  countByUserQuestionDay(userId: string, questionId: string, day: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM attempt WHERE user_id = ? AND question_id = ? AND substr(created_at,1,10) = ?').get(userId, questionId, day) as { c: number };
    return r.c;
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM attempt WHERE user_id = ?').run(userId);
  }
}

function rowToMemory(r: any): MemoryState {
  return {
    userId: r.user_id, questionId: r.question_id, ease: r.ease, intervalDays: r.interval_days,
    dueAt: r.due_at, streak: r.streak, lastResult: r.last_result === null ? null : !!r.last_result,
    lastReviewedAt: r.last_reviewed_at, passed: !!r.passed,
  };
}

export class MemoryRepository {
  constructor(private readonly db: Db) {}

  get(userId: string, questionId: string): MemoryState | undefined {
    const r = this.db.prepare('SELECT * FROM memory_state WHERE user_id = ? AND question_id = ?').get(userId, questionId);
    return r ? rowToMemory(r) : undefined;
  }

  byUser(userId: string): MemoryState[] {
    return (this.db.prepare('SELECT * FROM memory_state WHERE user_id = ?').all(userId) as any[]).map(rowToMemory);
  }

  all(): MemoryState[] {
    return (this.db.prepare('SELECT * FROM memory_state').all() as any[]).map(rowToMemory);
  }

  upsert(m: MemoryState): void {
    this.db.prepare(`INSERT INTO memory_state (user_id,question_id,ease,interval_days,due_at,streak,last_result,last_reviewed_at,passed)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id, question_id) DO UPDATE SET ease=excluded.ease, interval_days=excluded.interval_days,
        due_at=excluded.due_at, streak=excluded.streak, last_result=excluded.last_result,
        last_reviewed_at=excluded.last_reviewed_at, passed=excluded.passed`).run(
      m.userId, m.questionId, m.ease, m.intervalDays, m.dueAt, m.streak,
      m.lastResult === null ? null : m.lastResult ? 1 : 0, m.lastReviewedAt, m.passed ? 1 : 0,
    );
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM memory_state WHERE user_id = ?').run(userId);
  }
}

export interface RecheckTask {
  id: number;
  userId: string;
  scheduledAt: string;
  status: string;
  questionIds: string[];
  createdAt: string;
}

export class RecheckRepository {
  constructor(private readonly db: Db) {}

  insert(t: Omit<RecheckTask, 'id'>): number {
    const info = this.db.prepare('INSERT INTO recheck_task (user_id, scheduled_at, status, question_ids_json, created_at) VALUES (?,?,?,?,?)').run(
      t.userId, t.scheduledAt, t.status, JSON.stringify(t.questionIds), t.createdAt,
    );
    return Number(info.lastInsertRowid);
  }

  get(id: number): RecheckTask | undefined {
    const r = this.db.prepare('SELECT * FROM recheck_task WHERE id = ?').get(id) as any;
    if (!r) return undefined;
    return { id: r.id, userId: r.user_id, scheduledAt: r.scheduled_at, status: r.status, questionIds: JSON.parse(r.question_ids_json), createdAt: r.created_at };
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM recheck_task WHERE user_id = ?').run(userId);
  }
}

export class CheckinRepository {
  constructor(private readonly db: Db) {}

  mark(userId: string, date: string): void {
    this.db.prepare('INSERT OR IGNORE INTO checkin (user_id, date) VALUES (?,?)').run(userId, date);
  }

  datesByUser(userId: string): string[] {
    return (this.db.prepare('SELECT date FROM checkin WHERE user_id = ? ORDER BY date').all(userId) as any[]).map((r) => r.date);
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM checkin WHERE user_id = ?').run(userId);
  }
}

export class AuditRepository {
  constructor(private readonly db: Db) {}

  append(actor: string, action: string, target: string, detail: Record<string, unknown>, at: string): void {
    this.db.prepare('INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES (?,?,?,?,?)').run(
      actor, action, target, JSON.stringify(detail), at,
    );
  }

  list(limit = 100): { id: number; actor: string; action: string; target: string; detail: unknown; createdAt: string }[] {
    return (this.db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit) as any[]).map((r) => ({
      id: r.id, actor: r.actor, action: r.action, target: r.target,
      detail: r.detail ? JSON.parse(r.detail) : null, createdAt: r.created_at,
    }));
  }

  pseudonymizeUser(userId: string, alias: string): void {
    this.db.prepare('UPDATE audit_log SET actor = ? WHERE actor = ?').run(alias, userId);
    this.db.prepare('UPDATE audit_log SET target = ? WHERE target = ?').run(alias, userId);
  }
}

export interface IdempotencyRecord {
  userId: string;
  route: string;
  key: string;
  bodyHash: string;
  responseJson: string | null;
  inFlight: boolean;
  createdAt: string;
}

export class IdempotencyRepository {
  constructor(private readonly db: Db) {}

  get(userId: string, route: string, key: string): IdempotencyRecord | undefined {
    const r = this.db.prepare('SELECT * FROM idempotency WHERE user_id = ? AND route = ? AND key = ?').get(userId, route, key) as any;
    if (!r) return undefined;
    return { userId: r.user_id, route: r.route, key: r.key, bodyHash: r.body_hash, responseJson: r.response_json, inFlight: !!r.in_flight, createdAt: r.created_at };
  }

  insertInFlight(userId: string, route: string, key: string, bodyHash: string, createdAt: string): boolean {
    try {
      this.db.prepare('INSERT INTO idempotency (user_id, route, key, body_hash, response_json, in_flight, created_at) VALUES (?,?,?,?,NULL,1,?)').run(userId, route, key, bodyHash, createdAt);
      return true;
    } catch {
      return false;
    }
  }

  complete(userId: string, route: string, key: string, responseJson: string): void {
    this.db.prepare('UPDATE idempotency SET response_json = ?, in_flight = 0 WHERE user_id = ? AND route = ? AND key = ?').run(responseJson, userId, route, key);
  }

  delete(userId: string, route: string, key: string): void {
    this.db.prepare('DELETE FROM idempotency WHERE user_id = ? AND route = ? AND key = ?').run(userId, route, key);
  }

  purgeOlderThan(cutoffIso: string): void {
    this.db.prepare('DELETE FROM idempotency WHERE created_at < ?').run(cutoffIso);
  }
}

export class NonceRepository {
  constructor(private readonly db: Db) {}

  /** Returns false if nonce already exists (replay). */
  claim(nonce: string, expiresAt: string): boolean {
    try {
      this.db.prepare('INSERT INTO nonce (nonce, expires_at) VALUES (?,?)').run(nonce, expiresAt);
      return true;
    } catch {
      return false;
    }
  }

  purgeExpired(nowIso: string): void {
    this.db.prepare('DELETE FROM nonce WHERE expires_at < ?').run(nowIso);
  }
}

export class UserDeletedRepository {
  constructor(private readonly db: Db) {}

  isDeleted(userId: string): boolean {
    return !!this.db.prepare('SELECT 1 AS x FROM user_deleted WHERE user_id = ?').get(userId);
  }

  mark(userId: string, deletedAt: string, alias: string): void {
    this.db.prepare('INSERT OR REPLACE INTO user_deleted (user_id, deleted_at, alias) VALUES (?,?,?)').run(userId, deletedAt, alias);
  }
}
