#!/usr/bin/env node
// Restore a SQLite backup. Stop the service before running this.
// Usage: node scripts/restore-db.mjs <backupFile> [targetDb]
import fs from 'node:fs';

const src = process.argv[2];
const dest = process.argv[3] ?? process.env.DB_PATH ?? './learn.db';
if (!src || !fs.existsSync(src)) {
  console.error('usage: node scripts/restore-db.mjs <backup.db> [target.db]');
  process.exit(1);
}
if (fs.existsSync(dest)) {
  const safety = `${dest}.before-restore-${Date.now()}`;
  fs.copyFileSync(dest, safety);
  console.error(`existing db copied to ${safety}`);
}
fs.copyFileSync(src, dest);
console.log(`restored ${src} -> ${dest}`);
