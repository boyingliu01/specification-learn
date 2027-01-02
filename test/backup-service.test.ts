import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { envConfig, fixedClock } from '../src/config.js';
import { openDb } from '../src/storage/db.js';
import { BackupService } from '../src/services/backup-service.js';

const dirs: string[] = [];
function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-backup-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('backup service and scheduled backup', () => {
  it('writes an online SQLite backup and prunes expired backup files', async () => {
    const dir = tmpDir();
    const dbFile = path.join(dir, 'learn.db');
    const out = path.join(dir, 'backups');
    const db = openDb(dbFile);
    try {
      const config = envConfig({ dbPath: dbFile, backup: { dir: out, time: '03:00', retentionDays: 7 } });
      const service = new BackupService({ db, config });
      const first = await service.run(new Date('2026-12-26T03:00:00.000Z'));
      expect(fs.existsSync(first.file)).toBe(true);
      expect(first.bytes).toBeGreaterThan(0);
      const stale = path.join(out, 'learn-2026-12-01-old.db');
      fs.writeFileSync(stale, 'old');
      const old = new Date('2026-12-01T00:00:00.000Z');
      fs.utimesSync(stale, old, old);
      const second = await service.run(new Date('2026-12-26T03:05:00.000Z'));
      expect(second.removed).toBe(1);
      expect(fs.existsSync(stale)).toBe(false);
    } finally {
      db.close();
    }
  });

  it('scheduler runs backup once per local day when BACKUP_DIR is configured', async () => {
    const dir = tmpDir();
    const out = path.join(dir, 'backups');
    const clock = fixedClock('2026-12-26T01:00:00.000Z');
    const built = buildApp({
      config: {
        clock, dbPath: path.join(dir, 'learn.db'), gatewaySecret: 'test-secret',
        auditSalt: 'a', tombstoneSalt: 't', timezone: 'Asia/Shanghai', random: () => 0,
        backup: { dir: out, time: '03:00', retentionDays: 7 },
      },
    });
    try {
      const first = await built.scheduler.runBackup();
      expect(first.skipped).not.toBe(true);
      expect(fs.readdirSync(out).some((f) => /^learn-.*\.db$/.test(f))).toBe(true);
      const second = await built.scheduler.runBackup();
      expect(second.skipped).toBe(true);
      expect(second.reason).toBe('done');
    } finally {
      await built.app.close(); built.db.close();
    }
  });

  it('scheduler skips backup cleanly when not configured', async () => {
    const dir = tmpDir();
    const built = buildApp({
      config: {
        clock: fixedClock('2026-12-26T01:00:00.000Z'), dbPath: path.join(dir, 'learn.db'),
        gatewaySecret: 'test-secret', auditSalt: 'a', tombstoneSalt: 't', timezone: 'Asia/Shanghai', random: () => 0,
        backup: { dir: undefined, time: '03:00', retentionDays: 7 },
      },
    });
    try {
      const result = await built.scheduler.runBackup();
      expect(result.skipped).toBe(true);
      expect(result.reason).toBe('not_configured');
    } finally {
      await built.app.close(); built.db.close();
    }
  });
});
