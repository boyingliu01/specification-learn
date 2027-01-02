import fs from 'node:fs';
import path from 'node:path';
import { businessDate, type AppConfig } from '../config.js';
import type { Db } from '../storage/db.js';

export interface BackupResult {
  file: string;
  bytes: number;
  removed: number;
}

export interface BackupServiceDeps {
  db: Db;
  config: AppConfig;
}

/** Consistent SQLite online backup with retention pruning (scheduled or manual). */
export class BackupService {
  constructor(private readonly deps: BackupServiceDeps) {}

  async run(now: Date = this.deps.config.clock.now()): Promise<BackupResult> {
    const dir = this.deps.config.backup.dir;
    if (!dir) throw new Error('BACKUP_DIR is not configured');
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      throw new Error(`cannot create backup dir ${dir}: ${(err as Error).message}`);
    }
    const localDate = businessDate(now, this.deps.config.timezone);
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const file = path.join(dir, `learn-${localDate}-${stamp}.db`);
    try {
      await this.deps.db.backup(file);
    } catch (err) {
      throw new Error(`backup failed: ${(err as Error).message}`);
    }
    let bytes: number;
    try {
      bytes = fs.statSync(file).size;
    } catch (err) {
      throw new Error(`cannot stat backup ${file}: ${(err as Error).message}`);
    }
    const removed = this.prune(dir, now);
    return { file, bytes, removed };
  }

  private prune(dir: string, now: Date): number {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return 0;
    }
    const cutoff = now.getTime() - this.deps.config.backup.retentionDays * 86400000;
    let removed = 0;
    for (const name of names) {
      if (!/^learn-.*\.db$/.test(name)) continue;
      const full = path.join(dir, name);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile() && stat.mtimeMs < cutoff) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {
        // Best-effort retention: a file disappearing concurrently is fine.
      }
    }
    return removed;
  }
}
