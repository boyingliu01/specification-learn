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
      source_url TEXT,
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
      user_id_key TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nonce (
      nonce TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      kind TEXT NOT NULL,
      business_date TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_sent
      ON notification_log(user_id, kind, business_date) WHERE status IN ('pending', 'sent');
    CREATE INDEX IF NOT EXISTS idx_notification_user ON notification_log(user_id);
    CREATE TABLE IF NOT EXISTS user_preference (
      user_id TEXT PRIMARY KEY,
      push_enabled INTEGER NOT NULL DEFAULT 1,
      push_time TEXT NOT NULL DEFAULT '09:00',
      weekly_limit INTEGER NOT NULL DEFAULT 7,
      quiet_hours TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS feynman_submission (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      answer_text TEXT NOT NULL,
      business_date TEXT NOT NULL,
      sampled INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      reviewer TEXT,
      review_note TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_feynman_user ON feynman_submission(user_id);
    CREATE TABLE IF NOT EXISTS exam_pass (
      user_id TEXT NOT NULL,
      passed_at TEXT NOT NULL,
      PRIMARY KEY (user_id)
    );
    CREATE TABLE IF NOT EXISTS exam_draw (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      local_month TEXT NOT NULL,
      user_id TEXT NOT NULL,
      question_ids_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_draw_active
      ON exam_draw(local_month, user_id) WHERE status <> 'invalid';
    CREATE TABLE IF NOT EXISTS recheck_schedule (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_at TEXT NOT NULL,
      window_days INTEGER NOT NULL,
      ratio REAL NOT NULL,
      picked_users_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      executed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS scheduler_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task TEXT NOT NULL,
      local_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      lease_expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 1,
      result_json TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_scheduler_task_day ON scheduler_runs(task, local_date);
    CREATE TABLE IF NOT EXISTS question_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      comment TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      resolution TEXT,
      resolution_note TEXT,
      resolved_by TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_feedback_open ON question_feedback(question_id, user_id) WHERE status = 'open';
    CREATE INDEX IF NOT EXISTS idx_feedback_question ON question_feedback(question_id);
    CREATE INDEX IF NOT EXISTS idx_feedback_status ON question_feedback(status);
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      union_id TEXT UNIQUE,
      role TEXT NOT NULL DEFAULT 'learner',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      dingtalk_userid TEXT
    );
    CREATE TABLE IF NOT EXISTS learning_session (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      question_id TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'practice',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_session_user ON learning_session(user_id);
    CREATE TABLE IF NOT EXISTS union_id_history (
      union_key TEXT PRIMARY KEY,
      outcome TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS assist_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_assist_jobs_status ON assist_jobs(status);
    CREATE TABLE IF NOT EXISTS report_subscription (
      user_id TEXT PRIMARY KEY,
      frequency TEXT NOT NULL DEFAULT 'weekly',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS question_revision (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      root_id TEXT,
      parent_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_revision_question ON question_revision(question_id);
    CREATE INDEX IF NOT EXISTS idx_revision_root ON question_revision(root_id);
    CREATE TABLE IF NOT EXISTS recheck_grades (
      task_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      correct INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (task_id, user_id, question_id)
    );
    CREATE TABLE IF NOT EXISTS chat_session (
      user_id TEXT PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_inbound_event (
      message_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  // Idempotent column additions
  try {
    const cols = db.prepare('PRAGMA table_info(feynman_submission)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'assist_json')) db.exec('ALTER TABLE feynman_submission ADD COLUMN assist_json TEXT');
  } catch { /* table may not exist in fresh test contexts; CREATE handles it */ }
  try {
    const rcols = db.prepare('PRAGMA table_info(question_revision)').all() as { name: string }[];
    if (!rcols.some((c) => c.name === 'root_id')) db.exec('ALTER TABLE question_revision ADD COLUMN root_id TEXT');
    if (!rcols.some((c) => c.name === 'parent_id')) db.exec('ALTER TABLE question_revision ADD COLUMN parent_id TEXT');
    db.exec("UPDATE question_revision SET root_id = COALESCE(substr(question_id, 1, instr(question_id, '-v') - 1), question_id) WHERE root_id IS NULL");
    db.exec("UPDATE question_revision SET parent_id = root_id WHERE parent_id IS NULL");
  } catch { /* ignore */ }
  try {
    const qcols = db.prepare('PRAGMA table_info(question)').all() as { name: string }[];
    if (!qcols.some((c) => c.name === 'source_url')) db.exec('ALTER TABLE question ADD COLUMN source_url TEXT');
  } catch { /* ignore */ }
  try {
    const ucols = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
    if (!ucols.some((c) => c.name === 'dingtalk_userid')) db.exec('ALTER TABLE users ADD COLUMN dingtalk_userid TEXT');
  } catch { /* ignore */ }
}
