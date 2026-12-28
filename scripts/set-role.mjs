#!/usr/bin/env node
// One-off bootstrap/ops helper: set a user's role directly in the database.
// Usage: node scripts/set-role.mjs <dbPath> <userId> <learner|editor|admin>
import Database from 'better-sqlite3';

const [dbPath, userId, role] = process.argv.slice(2);
const ROLES = ['learner', 'editor', 'admin'];
if (!dbPath || !userId || !ROLES.includes(role)) {
  console.error('usage: node scripts/set-role.mjs <dbPath> <userId> <learner|editor|admin>');
  process.exit(1);
}
const db = new Database(dbPath);
try {
  const now = new Date().toISOString();
  const info = db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE user_id = ?').run(role, now, userId);
  if (info.changes === 0) {
    console.error(`user not found: ${userId} (the user must log in once first, or register via 用户管理)`);
    process.exit(1);
  }
  db.prepare('INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES (?,?,?,?,?)').run('cli', 'user.role.set', userId, JSON.stringify({ role }), now);
  console.log(`role of ${userId} set to ${role}`);
} finally {
  db.close();
}
