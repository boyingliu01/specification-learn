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

  setRole(userId: string, role: string, actor: string): UserResult<UserRecordOut> {
    if (!(USER_ROLES as readonly string[]).includes(role)) return { ok: false, status: 400, error: 'role 非法' };
    const u = this.deps.users.get(userId);
    if (!u) return { ok: false, status: 404, error: '用户不存在' };
    const now = this.deps.config.clock.now().toISOString();
    this.deps.users.setRole(userId, role, now);
    this.deps.audit.append(actor, 'user.role.change', userId, { role }, now);
    return { ok: true, value: toOut(this.deps.users.get(userId)!) };
  }

  setStatus(userId: string, status: 'active' | 'disabled', actor: string): UserResult<UserRecordOut> {
    const u = this.deps.users.get(userId);
    if (!u) return { ok: false, status: 404, error: '用户不存在' };
    const now = this.deps.config.clock.now().toISOString();
    this.deps.users.setStatus(userId, status, now);
    this.deps.audit.append(actor, `user.${status === 'disabled' ? 'disable' : 'enable'}`, userId, {}, now);
    return { ok: true, value: toOut(this.deps.users.get(userId)!) };
  }

  resolveByUnion(unionId: string): UserResult<{ user_id: string; role: string; status: string }> {
    const u = this.deps.users.getByUnion(unionId);
    if (!u) return { ok: false, status: 404, error: '未注册' };
    if (u.status === 'disabled') return { ok: false, status: 403, error: 'account_disabled' };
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
