#!/usr/bin/env node
// Consistent SQLite backup using better-sqlite3's online backup API.
// Usage: node scripts/backup-db.mjs [sourceDb] [outDir]
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2] ?? process.env.DB_PATH ?? './learn.db';
const outDir = process.argv[3] ?? process.env.BACKUP_DIR ?? './backups';
if (!fs.existsSync(src)) {
  console.error(`database not found: ${src}`);
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dest = path.join(outDir, `learn-${stamp}.db`);
const db = new Database(src, { readonly: true, fileMustExist: true });
try {
  await db.backup(dest);
} finally {
  db.close();
}
console.log(dest);
