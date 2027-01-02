// @no-test-required: extracted repository classes exercised by existing API integration tests (test/*.test.ts)
import type { Db } from './db.js';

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
