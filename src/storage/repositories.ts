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

  /** Count attempts on a business day: [day, day+1) local windows are converted to UTC ranges by caller. */
  countByUserQuestionBetween(userId: string, questionId: string, fromIso: string, toIso: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM attempt WHERE user_id = ? AND question_id = ? AND created_at >= ? AND created_at < ?').get(userId, questionId, fromIso, toIso) as { c: number };
    return r.c;
  }

  countByUserSourceSince(userId: string, source: string, sinceIso: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM attempt WHERE user_id = ? AND source = ? AND created_at >= ?').get(userId, source, sinceIso) as { c: number };
    return r.c;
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

  byUser(userId: string): RecheckTask[] {
    return (this.db.prepare('SELECT * FROM recheck_task WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId) as any[]).map((r) => ({
      id: r.id, userId: r.user_id, scheduledAt: r.scheduled_at, status: r.status, questionIds: JSON.parse(r.question_ids_json), createdAt: r.created_at,
    }));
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

  list(limit = 100, filter: { action?: string; actor?: string; target?: string; fromIso?: string; toIsoExclusive?: string } = {}) {
    const where: string[] = [];
    const params: any[] = [];
    if (filter.action) { where.push('action = ?'); params.push(filter.action); }
    if (filter.actor) { where.push('actor = ?'); params.push(filter.actor); }
    if (filter.target) { where.push('target = ?'); params.push(filter.target); }
    if (filter.fromIso) { where.push('created_at >= ?'); params.push(filter.fromIso); }
    if (filter.toIsoExclusive) { where.push('created_at < ?'); params.push(filter.toIsoExclusive); }
    const sql = `SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
    const rows = this.db.prepare(sql).all(...params, limit) as any[];
    return rows.map((r) => ({
      id: r.id, actor: r.actor, action: r.action, target: r.target,
      detail: r.detail ? JSON.parse(r.detail) : null, createdAt: r.created_at,
    }));
  }

  count(filter: { action?: string; actor?: string; target?: string; fromIso?: string; toIsoExclusive?: string } = {}): number {
    const where: string[] = [];
    const params: any[] = [];
    if (filter.action) { where.push('action = ?'); params.push(filter.action); }
    if (filter.actor) { where.push('actor = ?'); params.push(filter.actor); }
    if (filter.target) { where.push('target = ?'); params.push(filter.target); }
    if (filter.fromIso) { where.push('created_at >= ?'); params.push(filter.fromIso); }
    if (filter.toIsoExclusive) { where.push('created_at < ?'); params.push(filter.toIsoExclusive); }
    const r = this.db.prepare(`SELECT COUNT(*) AS c FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...params) as { c: number };
    return r.c;
  }

  pseudonymizeUser(userId: string, alias: string): void {
    this.db.prepare('UPDATE audit_log SET actor = ? WHERE actor = ?').run(alias, userId);
    this.db.prepare('UPDATE audit_log SET target = ? WHERE target = ?').run(alias, userId);
    // Recursively rewrite any string value equal to the user id (fail-closed: not key-name based).
    const rows = this.db.prepare('SELECT id, detail FROM audit_log WHERE detail LIKE ?').all(`%${userId}%`) as any[];
    for (const row of rows) {
      const parsed = JSON.parse(row.detail);
      const rewritten = rewriteValues(parsed, userId, alias);
      this.db.prepare('UPDATE audit_log SET detail = ? WHERE id = ?').run(JSON.stringify(rewritten), row.id);
    }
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
  constructor(private readonly db: Db, private readonly hashKey: (userId: string) => string) {}

  isDeleted(userId: string): boolean {
    return !!this.db.prepare('SELECT 1 AS x FROM user_deleted WHERE user_id_key = ?').get(this.hashKey(userId));
  }

  mark(userId: string, deletedAt: string): string {
    const key = this.hashKey(userId);
    this.db.prepare('INSERT OR REPLACE INTO user_deleted (user_id_key, alias, deleted_at) VALUES (?,?,?)').run(key, key, deletedAt);
    return key;
  }

  restore(userId: string): boolean {
    const info = this.db.prepare('DELETE FROM user_deleted WHERE user_id_key = ?').run(this.hashKey(userId));
    return info.changes > 0;
  }

  deletedKeys(): string[] {
    return (this.db.prepare('SELECT user_id_key FROM user_deleted').all() as any[]).map((r) => r.user_id_key);
  }
}

function rewriteValues(value: unknown, userId: string, alias: string): unknown {
  if (typeof value === 'string') return value === userId || value.includes(userId) ? value.split(userId).join(alias) : value;
  if (Array.isArray(value)) return value.map((v) => rewriteValues(v, userId, alias));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = rewriteValues(v, userId, alias);
    return out;
  }
  return value;
}

export interface NotificationLogRecord {
  id: number;
  userId: string;
  channel: string;
  kind: string;
  businessDate: string;
  payload: unknown;
  status: string;
  error: string | null;
  createdAt: string;
}

export class NotificationLogRepository {
  constructor(private readonly db: Db) {}

  insert(r: Omit<NotificationLogRecord, 'id'>): number | null {
    try {
      const info = this.db.prepare(
        'INSERT INTO notification_log (user_id, channel, kind, business_date, payload_json, status, error, created_at) VALUES (?,?,?,?,?,?,?,?)',
      ).run(r.userId, r.channel, r.kind, r.businessDate, JSON.stringify(r.payload), r.status, r.error, r.createdAt);
      return Number(info.lastInsertRowid);
    } catch (e) {
      if (String((e as Error).message).includes('UNIQUE')) return null;
      throw e;
    }
  }

  updateStatus(id: number, status: string, error: string | null): void {
    this.db.prepare('UPDATE notification_log SET status = ?, error = ? WHERE id = ?').run(status, error, id);
  }

  existsSent(userId: string, kind: string, businessDate: string): boolean {
    return !!this.db.prepare("SELECT 1 AS x FROM notification_log WHERE user_id = ? AND kind = ? AND business_date = ? AND status = 'sent'").get(userId, kind, businessDate);
  }

  countFailed(userId: string, kind: string, businessDate: string): number {
    const r = this.db.prepare("SELECT COUNT(*) AS c FROM notification_log WHERE user_id = ? AND kind = ? AND business_date = ? AND status = 'failed'").get(userId, kind, businessDate) as { c: number };
    return r.c;
  }

  countSentSince(userId: string, sinceIso: string): number {
    const r = this.db.prepare("SELECT COUNT(*) AS c FROM notification_log WHERE user_id = ? AND status = 'sent' AND created_at >= ?").get(userId, sinceIso) as { c: number };
    return r.c;
  }

  byUser(userId: string, limit = 100): NotificationLogRecord[] {
    return (this.db.prepare('SELECT * FROM notification_log WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit) as any[]).map((r) => ({
      id: r.id, userId: r.user_id, channel: r.channel, kind: r.kind, businessDate: r.business_date,
      payload: JSON.parse(r.payload_json), status: r.status, error: r.error, createdAt: r.created_at,
    }));
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM notification_log WHERE user_id = ?').run(userId);
  }
}

export interface UserPreferenceRecord {
  userId: string;
  pushEnabled: boolean;
  pushTime: string;
  weeklyLimit: number;
  quietHours: string | null;
  updatedAt: string;
}

export class UserPreferenceRepository {
  constructor(private readonly db: Db) {}

  get(userId: string): UserPreferenceRecord | undefined {
    const r = this.db.prepare('SELECT * FROM user_preference WHERE user_id = ?').get(userId) as any;
    if (!r) return undefined;
    return { userId: r.user_id, pushEnabled: !!r.push_enabled, pushTime: r.push_time, weeklyLimit: r.weekly_limit, quietHours: r.quiet_hours ?? null, updatedAt: r.updated_at };
  }

  upsert(p: UserPreferenceRecord): void {
    this.db.prepare(
      'INSERT INTO user_preference (user_id, push_enabled, push_time, weekly_limit, quiet_hours, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET push_enabled=excluded.push_enabled, push_time=excluded.push_time, weekly_limit=excluded.weekly_limit, quiet_hours=excluded.quiet_hours, updated_at=excluded.updated_at',
    ).run(p.userId, p.pushEnabled ? 1 : 0, p.pushTime, p.weeklyLimit, p.quietHours, p.updatedAt);
  }

  all(): UserPreferenceRecord[] {
    return (this.db.prepare('SELECT * FROM user_preference').all() as any[]).map((r) => ({
      userId: r.user_id, pushEnabled: !!r.push_enabled, pushTime: r.push_time, weeklyLimit: r.weekly_limit, quietHours: r.quiet_hours ?? null, updatedAt: r.updated_at,
    }));
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM user_preference WHERE user_id = ?').run(userId);
  }
}

export interface FeynmanSubmission {
  id: number;
  userId: string;
  questionId: string;
  answerText: string;
  businessDate: string;
  sampled: boolean;
  status: string;
  reviewer: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export class FeynmanRepository {
  constructor(private readonly db: Db) {}

  insert(s: Omit<FeynmanSubmission, 'id'>): number {
    const info = this.db.prepare(
      'INSERT INTO feynman_submission (user_id, question_id, answer_text, business_date, sampled, status, reviewer, review_note, reviewed_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    ).run(s.userId, s.questionId, s.answerText, s.businessDate, s.sampled ? 1 : 0, s.status, s.reviewer, s.reviewNote, s.reviewedAt, s.createdAt);
    return Number(info.lastInsertRowid);
  }

  get(id: number): FeynmanSubmission | undefined {
    const r = this.db.prepare('SELECT * FROM feynman_submission WHERE id = ?').get(id) as any;
    return r ? rowToFeynman(r) : undefined;
  }

  countByUserQuestionDay(userId: string, questionId: string, businessDate: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM feynman_submission WHERE user_id = ? AND question_id = ? AND business_date = ?').get(userId, questionId, businessDate) as { c: number };
    return r.c;
  }

  reviewQueue(limit = 100): FeynmanSubmission[] {
    return (this.db.prepare("SELECT * FROM feynman_submission WHERE sampled = 1 AND status = 'pending' ORDER BY id LIMIT ?").all(limit) as any[]).map(rowToFeynman);
  }

  all(): FeynmanSubmission[] {
    return (this.db.prepare('SELECT * FROM feynman_submission ORDER BY id').all() as any[]).map(rowToFeynman);
  }

  byUser(userId: string): FeynmanSubmission[] {
    return (this.db.prepare('SELECT * FROM feynman_submission WHERE user_id = ? ORDER BY id DESC').all(userId) as any[]).map(rowToFeynman);
  }

  review(id: number, status: string, reviewer: string, note: string | null, at: string): void {
    this.db.prepare('UPDATE feynman_submission SET status = ?, reviewer = ?, review_note = ?, reviewed_at = ? WHERE id = ?').run(status, reviewer, note, at, id);
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM feynman_submission WHERE user_id = ?').run(userId);
  }
}

function rowToFeynman(r: any): FeynmanSubmission {
  return {
    id: r.id, userId: r.user_id, questionId: r.question_id, answerText: r.answer_text, businessDate: r.business_date,
    sampled: !!r.sampled, status: r.status, reviewer: r.reviewer, reviewNote: r.review_note, reviewedAt: r.reviewed_at, createdAt: r.created_at,
  };
}

export interface ExamPassRecord {
  userId: string;
  passedAt: string;
}

export class ExamPassRepository {
  constructor(private readonly db: Db) {}

  mark(userId: string, passedAt: string): void {
    this.db.prepare('INSERT INTO exam_pass (user_id, passed_at) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET passed_at=excluded.passed_at').run(userId, passedAt);
  }

  get(userId: string): ExamPassRecord | undefined {
    const r = this.db.prepare('SELECT * FROM exam_pass WHERE user_id = ?').get(userId) as any;
    return r ? { userId: r.user_id, passedAt: r.passed_at } : undefined;
  }

  revoke(userId: string): void {
    this.db.prepare('DELETE FROM exam_pass WHERE user_id = ?').run(userId);
  }

  all(): ExamPassRecord[] {
    return (this.db.prepare('SELECT * FROM exam_pass').all() as any[]).map((r) => ({ userId: r.user_id, passedAt: r.passed_at }));
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM exam_pass WHERE user_id = ?').run(userId);
  }
}

export interface ExamDrawRecord {
  id: number;
  localMonth: string;
  userId: string;
  questionIds: string[];
  status: string;
  createdAt: string;
}

export class ExamDrawRepository {
  constructor(private readonly db: Db) {}

  insert(localMonth: string, userId: string, questionIds: string[], createdAt: string): number | null {
    try {
      const info = this.db.prepare('INSERT INTO exam_draw (local_month, user_id, question_ids_json, status, created_at) VALUES (?,?,?,?,?)').run(localMonth, userId, JSON.stringify(questionIds), 'pending', createdAt);
      return Number(info.lastInsertRowid);
    } catch (e) {
      if (String((e as Error).message).includes('UNIQUE')) return null;
      throw e;
    }
  }

  activeFor(localMonth: string, userId: string): ExamDrawRecord | undefined {
    const r = this.db.prepare("SELECT * FROM exam_draw WHERE local_month = ? AND user_id = ? AND status <> 'invalid'").get(localMonth, userId) as any;
    return r ? rowToDraw(r) : undefined;
  }

  countForMonth(localMonth: string, userId: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM exam_draw WHERE local_month = ? AND user_id = ?').get(localMonth, userId) as { c: number };
    return r.c;
  }

  latestFor(localMonth: string, userId: string): ExamDrawRecord | undefined {
    const r = this.db.prepare('SELECT * FROM exam_draw WHERE local_month = ? AND user_id = ? ORDER BY id DESC LIMIT 1').get(localMonth, userId) as any;
    return r ? rowToDraw(r) : undefined;
  }

  setStatus(id: number, status: string): void {
    this.db.prepare('UPDATE exam_draw SET status = ? WHERE id = ?').run(status, id);
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM exam_draw WHERE user_id = ?').run(userId);
  }

  byLocalMonth(localMonth: string): ExamDrawRecord[] {
    return (this.db.prepare('SELECT * FROM exam_draw WHERE local_month = ? ORDER BY id').all(localMonth) as any[]).map(rowToDraw);
  }
}

function rowToDraw(r: any): ExamDrawRecord {
  return { id: r.id, localMonth: r.local_month, userId: r.user_id, questionIds: JSON.parse(r.question_ids_json), status: r.status, createdAt: r.created_at };
}

export interface RecheckScheduleRecord {
  id: number;
  runAt: string;
  windowDays: number;
  ratio: number;
  pickedUsers: string[];
  createdAt: string;
  executed: boolean;
}

export class RecheckScheduleRepository {
  constructor(private readonly db: Db) {}

  insert(r: Omit<RecheckScheduleRecord, 'id' | 'executed'>): number {
    const info = this.db.prepare('INSERT INTO recheck_schedule (run_at, window_days, ratio, picked_users_json, created_at, executed) VALUES (?,?,?,?,?,0)').run(r.runAt, r.windowDays, r.ratio, JSON.stringify(r.pickedUsers), r.createdAt);
    return Number(info.lastInsertRowid);
  }

  list(): RecheckScheduleRecord[] {
    return (this.db.prepare('SELECT * FROM recheck_schedule ORDER BY id').all() as any[]).map(rowToSchedule);
  }

  pendingDue(nowIso: string): RecheckScheduleRecord[] {
    return (this.db.prepare('SELECT * FROM recheck_schedule WHERE executed = 0 AND run_at <= ? ORDER BY id').all(nowIso) as any[]).map(rowToSchedule);
  }

  markExecuted(id: number): void {
    this.db.prepare('UPDATE recheck_schedule SET executed = 1 WHERE id = ?').run(id);
  }

  removeUserFromSchedules(userId: string, nowIso: string): void {
    const rows = this.db.prepare('SELECT * FROM recheck_schedule').all() as any[];
    for (const row of rows) {
      const picked: string[] = JSON.parse(row.picked_users_json);
      if (!picked.includes(userId)) continue;
      const next = picked.filter((u) => u !== userId);
      if (next.length === 0) this.db.prepare('DELETE FROM recheck_schedule WHERE id = ?').run(row.id);
      else this.db.prepare('UPDATE recheck_schedule SET picked_users_json = ? WHERE id = ?').run(JSON.stringify(next), row.id);
    }
    void nowIso;
  }
}

function rowToSchedule(r: any): RecheckScheduleRecord {
  return { id: r.id, runAt: r.run_at, windowDays: r.window_days, ratio: r.ratio, pickedUsers: JSON.parse(r.picked_users_json), createdAt: r.created_at, executed: !!r.executed };
}

export interface SchedulerRunRecord {
  id: number;
  task: string;
  localDate: string;
  status: string;
  leaseExpiresAt: string;
  attempts: number;
  resultJson: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export class SchedulerRunRepository {
  constructor(private readonly db: Db) {}

  get(task: string, localDate: string): SchedulerRunRecord | undefined {
    const r = this.db.prepare('SELECT * FROM scheduler_runs WHERE task = ? AND local_date = ?').get(task, localDate) as any;
    return r ? rowToRun(r) : undefined;
  }

  /** Claim the lease for (task, localDate). Returns null when already in flight or done. */
  claim(task: string, localDate: string, nowIso: string, leaseExpiresAt: string): SchedulerRunRecord | null {
    const existing = this.get(task, localDate);
    if (!existing) {
      try {
        this.db.prepare('INSERT INTO scheduler_runs (task, local_date, status, lease_expires_at, attempts, started_at) VALUES (?,?,?,?,1,?)').run(task, localDate, 'running', leaseExpiresAt, nowIso);
        return this.get(task, localDate)!;
      } catch {
        return null;
      }
    }
    if (existing.status === 'success') return null;
    if (existing.status === 'running' && existing.leaseExpiresAt > nowIso) return null;
    this.db.prepare('UPDATE scheduler_runs SET status = ?, lease_expires_at = ?, attempts = attempts + 1, started_at = ?, finished_at = NULL WHERE id = ?').run('running', leaseExpiresAt, nowIso, existing.id);
    return this.get(task, localDate)!;
  }

  release(task: string, localDate: string): void {
    this.db.prepare('DELETE FROM scheduler_runs WHERE task = ? AND local_date = ?').run(task, localDate);
  }

  finish(task: string, localDate: string, status: 'success' | 'failed', result: unknown, nowIso: string): void {
    this.db.prepare('UPDATE scheduler_runs SET status = ?, result_json = ?, finished_at = ? WHERE task = ? AND local_date = ?').run(status, JSON.stringify(result), nowIso, task, localDate);
  }

  list(limit = 50): SchedulerRunRecord[] {
    return (this.db.prepare('SELECT * FROM scheduler_runs ORDER BY id DESC LIMIT ?').all(limit) as any[]).map(rowToRun);
  }
}

function rowToRun(r: any): SchedulerRunRecord {
  return { id: r.id, task: r.task, localDate: r.local_date, status: r.status, leaseExpiresAt: r.lease_expires_at, attempts: r.attempts, resultJson: r.result_json, startedAt: r.started_at, finishedAt: r.finished_at };
}


export interface FeedbackRecord {
  id: number;
  questionId: string;
  userId: string;
  reason: string;
  comment: string | null;
  status: string;
  resolution: string | null;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

function rowToFeedback(r: any): FeedbackRecord {
  return {
    id: r.id, questionId: r.question_id, userId: r.user_id, reason: r.reason, comment: r.comment,
    status: r.status, resolution: r.resolution, resolutionNote: r.resolution_note,
    resolvedBy: r.resolved_by, resolvedAt: r.resolved_at, createdAt: r.created_at,
  };
}

export class FeedbackRepository {
  constructor(private readonly db: Db) {}

  get(id: number): FeedbackRecord | undefined {
    const r = this.db.prepare('SELECT * FROM question_feedback WHERE id = ?').get(id) as any;
    return r ? rowToFeedback(r) : undefined;
  }

  findOpen(questionId: string, userId: string): FeedbackRecord | undefined {
    const r = this.db.prepare("SELECT * FROM question_feedback WHERE question_id = ? AND user_id = ? AND status = 'open'").get(questionId, userId) as any;
    return r ? rowToFeedback(r) : undefined;
  }

  countByUserQuestion(questionId: string, userId: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM question_feedback WHERE question_id = ? AND user_id = ?').get(questionId, userId) as { c: number };
    return r.c;
  }

  countByUserQuestionSince(questionId: string, userId: string, sinceIso: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM question_feedback WHERE question_id = ? AND user_id = ? AND created_at >= ?').get(questionId, userId, sinceIso) as { c: number };
    return r.c;
  }

  countByUserSince(userId: string, sinceIso: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM question_feedback WHERE user_id = ? AND created_at >= ?').get(userId, sinceIso) as { c: number };
    return r.c;
  }

  insert(r: { questionId: string; userId: string; reason: string; comment: string | null; createdAt: string }): number | null {
    try {
      const info = this.db.prepare('INSERT INTO question_feedback (question_id, user_id, reason, comment, status, created_at) VALUES (?,?,?,?,?,?)').run(
        r.questionId, r.userId, r.reason, r.comment, 'open', r.createdAt,
      );
      return Number(info.lastInsertRowid);
    } catch (e) {
      if (String((e as Error).message).includes('UNIQUE')) return null;
      throw e;
    }
  }

  openByQuestion(questionId: string): FeedbackRecord[] {
    return (this.db.prepare("SELECT * FROM question_feedback WHERE question_id = ? AND status = 'open' ORDER BY id").all(questionId) as any[]).map(rowToFeedback);
  }

  queue(status: 'open' | 'resolved', limit = 100, offset = 0): FeedbackRecord[] {
    return (this.db.prepare('SELECT * FROM question_feedback WHERE status = ? ORDER BY id DESC LIMIT ? OFFSET ?').all(status, limit, offset) as any[]).map(rowToFeedback);
  }

  countByStatus(status: string): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM question_feedback WHERE status = ?').get(status) as { c: number };
    return r.c;
  }

  resolve(id: number, resolution: string, note: string | null, resolvedBy: string, at: string): void {
    this.db.prepare("UPDATE question_feedback SET status = 'resolved', resolution = ?, resolution_note = ?, resolved_by = ?, resolved_at = ? WHERE id = ?").run(resolution, note, resolvedBy, at, id);
  }

  resolveAllOpen(questionId: string, resolution: string, note: string | null, resolvedBy: string, at: string): number {
    const info = this.db.prepare("UPDATE question_feedback SET status = 'resolved', resolution = ?, resolution_note = ?, resolved_by = ?, resolved_at = ? WHERE question_id = ? AND status = 'open'").run(resolution, note, resolvedBy, at, questionId);
    return info.changes;
  }

  deleteByQuestion(questionId: string): void {
    this.db.prepare('DELETE FROM question_feedback WHERE question_id = ?').run(questionId);
  }

  /** Run a function atomically (SQLite transaction). */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM question_feedback WHERE user_id = ?').run(userId);
  }
}


export interface UserRecord {
  userId: string;
  unionId: string | null;
  role: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

function rowToUser(r: any): UserRecord {
  return { userId: r.user_id, unionId: r.union_id, role: r.role, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at };
}

export class UserRepository {
  constructor(private readonly db: Db) {}

  get(userId: string): UserRecord | undefined {
    const r = this.db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId) as any;
    return r ? rowToUser(r) : undefined;
  }

  getByUnion(unionId: string): UserRecord | undefined {
    const r = this.db.prepare('SELECT * FROM users WHERE union_id = ?').get(unionId) as any;
    return r ? rowToUser(r) : undefined;
  }

  insert(u: { userId: string; unionId: string; role: string; status?: string; at: string }): UserRecord {
    this.db.prepare('INSERT INTO users (user_id, union_id, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?)').run(
      u.userId, u.unionId, u.role, u.status ?? 'active', u.at, u.at,
    );
    return this.get(u.userId)!;
  }

  setRole(userId: string, role: string, at: string): void {
    this.db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE user_id = ?').run(role, at, userId);
  }

  setStatus(userId: string, status: string, at: string): void {
    this.db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE user_id = ?').run(status, at, userId);
  }

  getDingtalkUserId(userId: string): string | undefined {
    const r = this.db.prepare('SELECT dingtalk_userid FROM users WHERE user_id = ?').get(userId) as { dingtalk_userid?: string | null } | undefined;
    return r?.dingtalk_userid ?? undefined;
  }

  setDingtalkUserId(userId: string, dingtalkUserId: string): void {
    this.db.prepare('UPDATE users SET dingtalk_userid = ?, updated_at = ? WHERE user_id = ?').run(dingtalkUserId, new Date().toISOString(), userId);
  }

  list(filter: { status?: string; role?: string; limit?: number; offset?: number } = {}): UserRecord[] {
    const where: string[] = [];
    const params: any[] = [];
    if (filter.status) { where.push('status = ?'); params.push(filter.status); }
    if (filter.role) { where.push('role = ?'); params.push(filter.role); }
    const sql = `SELECT * FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at, user_id LIMIT ? OFFSET ?`;
    return (this.db.prepare(sql).all(...params, filter.limit ?? 100, filter.offset ?? 0) as any[]).map(rowToUser);
  }

  count(filter: { status?: string; role?: string } = {}): number {
    const where: string[] = [];
    const params: any[] = [];
    if (filter.status) { where.push('status = ?'); params.push(filter.status); }
    if (filter.role) { where.push('role = ?'); params.push(filter.role); }
    const r = this.db.prepare(`SELECT COUNT(*) AS c FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...params) as { c: number };
    return r.c;
  }

  delete(userId: string): void {
    this.db.prepare('DELETE FROM users WHERE user_id = ?').run(userId);
  }
}

export interface SessionRecord {
  id: number;
  userId: string;
  questionId: string | null;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  source: string;
  createdAt: string;
}

function rowToSession(r: any): SessionRecord {
  return { id: r.id, userId: r.user_id, questionId: r.question_id, startedAt: r.started_at, endedAt: r.ended_at, durationMs: r.duration_ms, source: r.source, createdAt: r.created_at };
}

export class LearningSessionRepository {
  constructor(private readonly db: Db) {}

  insert(s: { userId: string; questionId: string | null; startedAt: string; source: string; createdAt: string }): number {
    const info = this.db.prepare('INSERT INTO learning_session (user_id, question_id, started_at, source, created_at) VALUES (?,?,?,?,?)').run(
      s.userId, s.questionId, s.startedAt, s.source, s.createdAt,
    );
    return Number(info.lastInsertRowid);
  }

  get(id: number): SessionRecord | undefined {
    const r = this.db.prepare('SELECT * FROM learning_session WHERE id = ?').get(id) as any;
    return r ? rowToSession(r) : undefined;
  }

  openSessions(userId: string): SessionRecord[] {
    return (this.db.prepare('SELECT * FROM learning_session WHERE user_id = ? AND ended_at IS NULL').all(userId) as any[]).map(rowToSession);
  }

  end(id: number, endedAt: string, durationMs: number): void {
    this.db.prepare('UPDATE learning_session SET ended_at = ?, duration_ms = ? WHERE id = ?').run(endedAt, durationMs, id);
  }

  byUser(userId: string, limit = 20): SessionRecord[] {
    return (this.db.prepare('SELECT * FROM learning_session WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit) as any[]).map(rowToSession);
  }

  all(): SessionRecord[] {
    return (this.db.prepare('SELECT * FROM learning_session').all() as any[]).map(rowToSession);
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM learning_session WHERE user_id = ?').run(userId);
  }
}


export class UnionHistoryRepository {
  constructor(private readonly db: Db) {}

  record(unionKey: string, outcome: string, at: string): void {
    this.db.prepare('INSERT OR REPLACE INTO union_id_history (union_key, outcome, created_at) VALUES (?,?,?)').run(unionKey, outcome, at);
  }

  get(unionKey: string): string | undefined {
    const r = this.db.prepare('SELECT outcome FROM union_id_history WHERE union_key = ?').get(unionKey) as { outcome: string } | undefined;
    return r?.outcome;
  }
}

export interface AssistJobRecord {
  id: number;
  submissionId: number;
  status: string;
  createdAt: string;
  finishedAt: string | null;
}

export class AssistJobRepository {
  constructor(private readonly db: Db) {}

  insert(submissionId: number, at: string): number {
    const info = this.db.prepare('INSERT INTO assist_jobs (submission_id, status, created_at) VALUES (?,?,?)').run(submissionId, 'pending', at);
    return Number(info.lastInsertRowid);
  }

  get(id: number): AssistJobRecord | undefined {
    const r = this.db.prepare('SELECT * FROM assist_jobs WHERE id = ?').get(id) as any;
    return r ? rowToJob(r) : undefined;
  }

  pending(): AssistJobRecord[] {
    return (this.db.prepare("SELECT * FROM assist_jobs WHERE status = 'pending' ORDER BY id").all() as any[]).map(rowToJob);
  }

  finish(id: number, status: string, at: string): void {
    this.db.prepare('UPDATE assist_jobs SET status = ?, finished_at = ? WHERE id = ?').run(status, at, id);
  }

  deleteBySubmission(submissionId: number): void {
    this.db.prepare('DELETE FROM assist_jobs WHERE submission_id = ?').run(submissionId);
  }
}

function rowToJob(r: any): AssistJobRecord {
  return { id: r.id, submissionId: r.submission_id, status: r.status, createdAt: r.created_at, finishedAt: r.finished_at };
}


export class RecheckGradeRepository {
  constructor(private readonly db: Db) {}

  record(taskId: number, userId: string, questionId: string, correct: boolean, at: string): void {
    this.db.prepare(
      'INSERT INTO recheck_grades (task_id, user_id, question_id, correct, created_at) VALUES (?,?,?,?,?) ON CONFLICT(task_id, user_id, question_id) DO UPDATE SET correct = excluded.correct, created_at = excluded.created_at',
    ).run(taskId, userId, questionId, correct ? 1 : 0, at);
  }

  byTask(taskId: number, userId: string): { questionId: string; correct: boolean }[] {
    return (this.db.prepare('SELECT question_id, correct FROM recheck_grades WHERE task_id = ? AND user_id = ? ORDER BY question_id').all(taskId, userId) as any[])
      .map((r) => ({ questionId: r.question_id, correct: !!r.correct }));
  }
}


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


export interface ReportSubscriptionRecord {
  userId: string;
  frequency: 'weekly' | 'monthly';
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export class ReportSubscriptionRepository {
  constructor(private readonly db: Db) {}

  get(userId: string): ReportSubscriptionRecord | undefined {
    const r = this.db.prepare('SELECT * FROM report_subscription WHERE user_id = ?').get(userId) as any;
    if (!r) return undefined;
    return { userId: r.user_id, frequency: r.frequency, enabled: !!r.enabled, createdAt: r.created_at, updatedAt: r.updated_at };
  }

  upsert(rec: ReportSubscriptionRecord): void {
    this.db.prepare(
      'INSERT INTO report_subscription (user_id, frequency, enabled, created_at, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET frequency=excluded.frequency, enabled=excluded.enabled, updated_at=excluded.updated_at',
    ).run(rec.userId, rec.frequency, rec.enabled ? 1 : 0, rec.createdAt, rec.updatedAt);
  }

  all(): ReportSubscriptionRecord[] {
    return (this.db.prepare('SELECT * FROM report_subscription').all() as any[]).map((r) => ({
      userId: r.user_id, frequency: r.frequency, enabled: !!r.enabled, createdAt: r.created_at, updatedAt: r.updated_at,
    }));
  }

  deleteByUser(userId: string): void {
    this.db.prepare('DELETE FROM report_subscription WHERE user_id = ?').run(userId);
  }
}
