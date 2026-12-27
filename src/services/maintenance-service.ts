import type { AppConfig } from '../config.js';
import type { Db } from '../storage/db.js';

export interface CleanupResult {
  dry_run: boolean;
  retention_days: number;
  audit_retention_days: number;
  deleted: Record<string, number>;
}

export class MaintenanceService {
  constructor(private readonly deps: { db: Db; config: AppConfig }) {}

  cleanup(input: { retention_days?: number; audit_retention_days?: number; dry_run?: boolean; actor: string }): { ok: true; value: CleanupResult } | { ok: false; status: number; error: string } {
    const retention = input.retention_days ?? 365;
    const auditRetention = input.audit_retention_days ?? 180;
    if (!Number.isInteger(retention) || retention < 7 || retention > 3650) return { ok: false, status: 400, error: 'retention_days 应为 7..3650 的整数' };
    if (!Number.isInteger(auditRetention) || auditRetention < 180 || auditRetention > 3650) return { ok: false, status: 400, error: 'audit_retention_days 应为 180..3650 的整数' };
    const dryRun = input.dry_run !== false; // default dry_run=true
    const now = this.deps.config.clock.now();
    const retentionCutoff = new Date(now.getTime() - retention * 86400000).toISOString();
    const auditCutoff = new Date(now.getTime() - auditRetention * 86400000).toISOString();
    const idemCutoff = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
    const nowIso = now.toISOString();
    const db = this.deps.db;

    const count = (sql: string, ...params: unknown[]) => (db.prepare(sql).get(...params) as { c: number }).c;
    const deleted: Record<string, number> = {
      idempotency: count('SELECT COUNT(*) AS c FROM idempotency WHERE created_at < ?', idemCutoff),
      nonce: count('SELECT COUNT(*) AS c FROM nonce WHERE expires_at < ?', nowIso),
      notification_log: count('SELECT COUNT(*) AS c FROM notification_log WHERE created_at < ?', retentionCutoff),
      learning_session: count('SELECT COUNT(*) AS c FROM learning_session WHERE created_at < ?', retentionCutoff),
      recheck_grades: count('SELECT COUNT(*) AS c FROM recheck_grades WHERE created_at < ?', retentionCutoff),
      recheck_task: count('SELECT COUNT(*) AS c FROM recheck_task WHERE created_at < ?', retentionCutoff),
      audit_log: count("SELECT COUNT(*) AS c FROM audit_log WHERE created_at < ? AND action NOT IN ('maintenance.cleanup','audit.purged')", auditCutoff),
    };
    if (!dryRun) {
      // one transaction: deletes + audit rows commit together (a mid-run failure leaves nothing purged)
      db.transaction(() => {
        db.prepare('DELETE FROM idempotency WHERE created_at < ?').run(idemCutoff);
        db.prepare('DELETE FROM nonce WHERE expires_at < ?').run(nowIso);
        db.prepare('DELETE FROM notification_log WHERE created_at < ?').run(retentionCutoff);
        db.prepare('DELETE FROM learning_session WHERE created_at < ?').run(retentionCutoff);
        db.prepare('DELETE FROM recheck_grades WHERE created_at < ?').run(retentionCutoff);
        db.prepare('DELETE FROM recheck_task WHERE created_at < ?').run(retentionCutoff);
        if (deleted.audit_log! > 0) {
          db.prepare("DELETE FROM audit_log WHERE created_at < ? AND action NOT IN ('maintenance.cleanup','audit.purged')").run(auditCutoff);
          db.prepare('INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES (?,?,?,?,?)').run(
            input.actor, 'audit.purged', 'audit_log', JSON.stringify({ deleted_count: deleted.audit_log, cutoff: auditCutoff }), nowIso,
          );
        }
        db.prepare('INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES (?,?,?,?,?)').run(
          input.actor, 'maintenance.cleanup', 'maintenance', JSON.stringify({ retention_days: retention, audit_retention_days: auditRetention, deleted }), nowIso,
        );
      })();
    }
    return { ok: true, value: { dry_run: dryRun, retention_days: retention, audit_retention_days: auditRetention, deleted } };
  }

  stats() {
    const db = this.deps.db;
    const tables = ['attempt', 'memory_state', 'question', 'question_feedback', 'notification_log', 'learning_session', 'recheck_grades', 'audit_log', 'users', 'feynman_submission', 'question_revision'];
    const counts: Record<string, number> = {};
    for (const t of tables) {
      counts[t] = (db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number }).c;
    }
    return { tables: counts };
  }
}
