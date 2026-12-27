import type { AppConfig } from '../config.js';
import type { UserRepository, AuditRepository, UserDeletedRepository, AttemptRepository, MemoryRepository, ExamPassRepository } from '../storage/repositories.js';

export const USER_ROLES = ['learner', 'editor', 'admin'] as const;
const ROLE_RANK: Record<string, number> = { learner: 1, editor: 2, admin: 3 };

export type UserResult<T = unknown> = { ok: true; value: T; status?: number } | { ok: false; status: number; error: string };

export class UserService {
  constructor(
    private readonly deps: {
      users: UserRepository;
      deleted: UserDeletedRepository;
      attempts: AttemptRepository;
      memory: MemoryRepository;
      examPasses: ExamPassRepository;
      audit: AuditRepository;
      config: AppConfig;
      db?: import('better-sqlite3').Database;
      unionHistory?: import('../storage/repositories.js').UnionHistoryRepository;
      hmacTombstone?: (v: string) => string;
    },
  ) {}

  register(input: { unionId: string; userId?: string; role?: string }): UserResult<UserRecordOut> {
    const { users, deleted, audit, config } = this.deps;
    const unionId = (input.unionId ?? '').trim();
    if (!unionId) return { ok: false, status: 400, error: 'union_id 必填' };
    const userId = input.userId === undefined ? unionId : input.userId;
    if (userId !== unionId) return { ok: false, status: 400, error: 'user_id 必须等于 union_id' };
    const role = input.role ?? 'learner';
    if (!(USER_ROLES as readonly string[]).includes(role)) return { ok: false, status: 400, error: 'role 非法' };
    const hist = this.deps.unionHistory?.get(this.unionKey(unionId));
    if (hist === 'merged') return { ok: false, status: 403, error: 'account_merged' };
    if (hist === 'deleted') return { ok: false, status: 403, error: 'account_deleted' };
    const existing = users.getByUnion(unionId);
    if (existing) return { ok: true, value: toOut(existing), status: 200 };
    const now = config.clock.now().toISOString();
    // 墓碑：命中则清墓碑（复活）+ 审计
    if (deleted.isDeleted(userId)) {
      deleted.restore(userId);
      audit.append(userId, 'user.revive', userId, {}, now);
    }
    const u = users.insert({ userId, unionId, role, status: 'active', at: now });
    audit.append(userId, 'user.register', userId, { role }, now);
    return { ok: true, value: toOut(u), status: 201 };
  }

  list(filter: { status?: string; role?: string; limit?: number; offset?: number }) {
    return { users: this.deps.users.list(filter).map(toOut), total: this.deps.users.count(filter) };
  }

  get(userId: string): UserResult<UserRecordOut> {
    const u = this.deps.users.get(userId);
    if (!u) return { ok: false, status: 404, error: '用户不存在' };
    return { ok: true, value: toOut(u) };
  }

  private activeAdminCount(): number {
    return this.deps.users.count({ role: 'admin', status: 'active' });
  }

  private isLastAdmin(userId: string): boolean {
    const u = this.deps.users.get(userId);
    return !!u && u.role === 'admin' && u.status === 'active' && this.activeAdminCount() <= 1;
  }

  setRole(userId: string, role: string, actor: string): UserResult<UserRecordOut> {
    if (!(USER_ROLES as readonly string[]).includes(role)) return { ok: false, status: 400, error: 'role 非法' };
    const u = this.deps.users.get(userId);
    if (!u) return { ok: false, status: 404, error: '用户不存在' };
    const now = this.deps.config.clock.now().toISOString();
    const dbx = this.deps.db;
    const doWrite = () => {
      if (role !== 'admin' && this.isLastAdmin(userId)) return { ok: false as const, status: 409, error: 'last_admin' };
      this.deps.users.setRole(userId, role, now);
      this.deps.audit.append(actor, 'user.role.change', userId, { role }, now);
      return { ok: true as const, value: toOut(this.deps.users.get(userId)!) };
    };
    return dbx ? dbx.transaction(doWrite)() : doWrite();
  }

  setStatus(userId: string, status: 'active' | 'disabled', actor: string): UserResult<UserRecordOut> {
    const u = this.deps.users.get(userId);
    if (!u) return { ok: false, status: 404, error: '用户不存在' };
    const now = this.deps.config.clock.now().toISOString();
    const dbx = this.deps.db;
    const doWrite = () => {
      if (status === 'disabled' && this.isLastAdmin(userId)) return { ok: false as const, status: 409, error: 'last_admin' };
      this.deps.users.setStatus(userId, status, now);
      this.deps.audit.append(actor, `user.${status === 'disabled' ? 'disable' : 'enable'}`, userId, {}, now);
      return { ok: true as const, value: toOut(this.deps.users.get(userId)!) };
    };
    return dbx ? dbx.transaction(doWrite)() : doWrite();
  }

  stats() {
    const users = this.deps.users.list({ limit: 100000 });
    const byRole: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    for (const u of users) {
      byRole[u.role] = (byRole[u.role] ?? 0) + 1;
      byStatus[u.status] = (byStatus[u.status] ?? 0) + 1;
    }
    return { by_role: byRole, by_status: byStatus, bootstrap: Object.keys(this.deps.config.bootstrapUsers ?? {}).length, total: users.length };
  }

  /** Check last-admin before deleting a user (self or admin). Recovery path exists only if bootstrapUsers has an admin. */
  assertCanDelete(targetUserId: string, selfDelete = false): UserResult<null> {
    if (this.isLastAdmin(targetUserId)) {
      const hasBootstrapAdmin = Object.values(this.deps.config.bootstrapUsers ?? {}).includes('admin');
      if (selfDelete && hasBootstrapAdmin) return { ok: true, value: null };
      return { ok: false, status: 409, error: 'last_admin' };
    }
    return { ok: true, value: null };
  }

  /**
   * Merge source user into target: in-place UPDATE (IDs preserved), union_id history tombstone,
   * source status=merged, union_id=NULL. Runs in a single transaction.
   */
  merge(sourceUserId: string, targetUserId: string, actor: string): UserResult<{ merged_rows: Record<string, number> }> {
    const { users, deleted, audit, config } = this.deps;
    if (!targetUserId) return { ok: false, status: 400, error: 'target_user_id 必填' };
    if (sourceUserId === targetUserId) return { ok: false, status: 400, error: '源与目标相同' };
    const source = users.get(sourceUserId);
    if (!source) return { ok: false, status: 404, error: '源用户不存在' };
    const target = users.get(targetUserId);
    if (!target) return { ok: false, status: 404, error: '目标用户不存在' };
    if (source.status === 'merged' || source.status === 'disabled' || source.status === 'deleted' || deleted.isDeleted(sourceUserId)) {
      return { ok: false, status: 409, error: '源用户状态不可合并' };
    }
    if (source.role === 'admin' && source.status === 'active' && this.activeAdminCount() <= 1) {
      return { ok: false, status: 409, error: 'last_admin' };
    }
    const now = config.clock.now().toISOString();
    const dbx = this.deps.db!;
    const rows = dbx.transaction(() => {
      if (source.unionId) {
        const key = this.unionKey(source.unionId);
        this.deps.unionHistory?.record(key, 'merged', now);
      }
      const res: Record<string, number> = {};
      const tables: [string, string][] = [
        ['attempt', 'user_id'], ['memory_state', 'user_id'], ['checkin', 'user_id'], ['feynman_submission', 'user_id'],
        ['exam_pass', 'user_id'], ['exam_draw', 'user_id'], ['notification_log', 'user_id'], ['learning_session', 'user_id'],
        ['question_feedback', 'user_id'], ['user_preference', 'user_id'], ['recheck_task', 'user_id'],
      ];
      for (const [table] of tables) {
        const info = dbx.prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`).run(targetUserId, sourceUserId);
        res[table] = info.changes;
      }
      // recheck_schedule picked_users_json replacement
      const sched = dbx.prepare('SELECT id, picked_users_json FROM recheck_schedule').all() as any[];
      let n = 0;
      for (const row of sched) {
        const picked: string[] = JSON.parse(row.picked_users_json);
        if (picked.includes(sourceUserId)) {
          const next = [...new Set(picked.map((u) => (u === sourceUserId ? targetUserId : u)))];
          dbx.prepare('UPDATE recheck_schedule SET picked_users_json = ? WHERE id = ?').run(JSON.stringify(next), row.id);
          n += 1;
        }
      }
      res.recheck_schedule = n;
      dbx.prepare("UPDATE users SET status = 'merged', union_id = NULL, updated_at = ? WHERE user_id = ?").run(now, sourceUserId);
      this.deps.users.setStatus(targetUserId, target.status, now);
      audit.append(actor, 'user.merge', sourceUserId, { target: targetUserId, rows: res }, now);
      return res;
    })();
    return { ok: true, value: { merged_rows: rows } };
  }

  private unionKey(unionId: string): string {
    return this.deps.hmacTombstone ? this.deps.hmacTombstone(unionId) : unionId;
  }

  resolveByUnion(unionId: string): UserResult<{ user_id: string; role: string; status: string }> {
    const hist = this.deps.unionHistory?.get(this.unionKey(unionId));
    if (hist === 'merged') return { ok: false, status: 403, error: 'account_merged' };
    if (hist === 'deleted') return { ok: false, status: 403, error: 'account_deleted' };
    const u = this.deps.users.getByUnion(unionId);
    if (!u) return { ok: false, status: 404, error: '未注册' };
    if (u.status === 'disabled') return { ok: false, status: 403, error: 'account_disabled' };
    if (u.status === 'merged') return { ok: false, status: 403, error: 'account_merged' };
    return { ok: true, value: { user_id: u.userId, role: u.role, status: u.status } };
  }

  /**
   * Resolve effective role for a request.
   * Order: tombstone → 403 (caller must handle); users row → disabled 403 / min(role, headerRole);
   * no row → bootstrap list → role; else learner.
   */
  effectiveRole(userId: string, headerRole: string): { ok: true; role: string } | { ok: false; status: number; error: string } {
    const { users, deleted, config } = this.deps;
    if (deleted.isDeleted(userId)) return { ok: false, status: 403, error: 'account_deleted' };
    const u = users.get(userId);
    if (u) {
      if (u.status === 'disabled') return { ok: false, status: 403, error: 'account_disabled' };
      if (u.status === 'merged') return { ok: false, status: 403, error: 'account_merged' };
      const dbRole = u.role;
      const h = USER_ROLES.includes(headerRole as (typeof USER_ROLES)[number]) ? headerRole : 'learner';
      const eff = (ROLE_RANK[dbRole] ?? 1) <= (ROLE_RANK[h] ?? 1) ? dbRole : h;
      return { ok: true, role: eff };
    }
    const boot = config.bootstrapUsers?.[userId];
    if (boot && USER_ROLES.includes(boot as (typeof USER_ROLES)[number])) return { ok: true, role: boot };
    void headerRole;
    return { ok: true, role: 'learner' };
  }
}

export interface UserRecordOut {
  user_id: string;
  union_id: string | null;
  role: string;
  status: string;
  created_at: string;
}

function toOut(u: { userId: string; unionId: string | null; role: string; status: string; createdAt: string }): UserRecordOut {
  return { user_id: u.userId, union_id: u.unionId, role: u.role, status: u.status, created_at: u.createdAt };
}
