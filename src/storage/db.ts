import Database from 'better-sqlite3';

export type Db = Database.Database;

export function openDb(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS question (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      dimension TEXT NOT NULL,
      difficulty INTEGER NOT NULL,
      prompt TEXT NOT NULL,
      options_json TEXT,
      answer_json TEXT NOT NULL,
      explanation TEXT NOT NULL,
      source TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      must_know INTEGER NOT NULL DEFAULT 0,
      items_json TEXT,
      rubric_json TEXT,
      time_limit_sec INTEGER,
      status TEXT NOT NULL DEFAULT 'draft',
      version INTEGER NOT NULL DEFAULT 1,
      reviewed_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attempt (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      correct INTEGER NOT NULL,
      answer TEXT NOT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attempt_user ON attempt(user_id);
    CREATE INDEX IF NOT EXISTS idx_attempt_question ON attempt(question_id);
    CREATE TABLE IF NOT EXISTS memory_state (
      user_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      ease REAL NOT NULL DEFAULT 2.5,
      interval_days INTEGER NOT NULL DEFAULT 0,
      due_at TEXT NOT NULL,
      streak INTEGER NOT NULL DEFAULT 0,
      last_result INTEGER,
      last_reviewed_at TEXT,
      passed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, question_id)
    );
    CREATE TABLE IF NOT EXISTS recheck_task (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      question_ids_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS checkin (
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      PRIMARY KEY (user_id, date)
    );
    CREATE TABLE IF NOT EXISTS idempotency (
      user_id TEXT NOT NULL,
      route TEXT NOT NULL,
      key TEXT NOT NULL,
      body_hash TEXT NOT NULL,
      response_json TEXT,
      in_flight INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, route, key)
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_deleted (
      user_id TEXT PRIMARY KEY,
      deleted_at TEXT NOT NULL,
      alias TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nonce (
      nonce TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    );
  `);
}
