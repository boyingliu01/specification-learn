// @no-test-required: covered by test/chat.test.ts integration and unit cases
import type { Db } from './db.js';

export interface ChatSessionRecord {
  userId: string;
  state: unknown;
  updatedAt: string;
  expiresAt: string;
}

export class ChatSessionRepository {
  constructor(private readonly db: Db) {}

  get(userId: string): ChatSessionRecord | undefined {
    const r = this.db.prepare('SELECT * FROM chat_session WHERE user_id = ?').get(userId) as any;
    if (!r) return undefined;
    return { userId: r.user_id, state: JSON.parse(r.state_json), updatedAt: r.updated_at, expiresAt: r.expires_at };
  }

  save(userId: string, state: unknown, nowIso: string, expiresAt: string): void {
    this.db.prepare(
      'INSERT INTO chat_session (user_id, state_json, updated_at, expires_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at, expires_at=excluded.expires_at',
    ).run(userId, JSON.stringify(state), nowIso, expiresAt);
  }

  delete(userId: string): void {
    this.db.prepare('DELETE FROM chat_session WHERE user_id = ?').run(userId);
  }

  deleteExpired(nowIso: string): void {
    this.db.prepare('DELETE FROM chat_session WHERE expires_at <= ?').run(nowIso);
  }
}

export class ChatInboundEventRepository {
  constructor(private readonly db: Db) {}

  /** Insert-first dedupe: returns false when the DingTalk messageId was already handled. */
  claim(messageId: string, userId: string, nowIso: string): boolean {
    const info = this.db.prepare(
      'INSERT OR IGNORE INTO chat_inbound_event (message_id, user_id, status, created_at) VALUES (?,?,?,?)',
    ).run(messageId, userId, 'processing', nowIso);
    return info.changes > 0;
  }

  setStatus(messageId: string, status: string): void {
    this.db.prepare('UPDATE chat_inbound_event SET status = ? WHERE message_id = ?').run(status, messageId);
  }

  deleteOlderThan(iso: string): void {
    this.db.prepare('DELETE FROM chat_inbound_event WHERE created_at < ?').run(iso);
  }
}
