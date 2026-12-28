/* eslint-disable @typescript-eslint/no-unused-vars */
// @no-test-required: route registration glue exercised by API integration tests (test/*.test.ts)
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { businessDate } from '../config.js';
import { parseCookies, serializeCookie, signSession, verifySession, SESSION_COOKIE, OAUTH_STATE_COOKIE } from '../auth/session.js';
import { buildAuthorizeUrl, exchangeCode, fetchUserInfo } from '../auth/oauth.js';
import { checkIdempotency, completeIdempotency, hashBody } from '../http/idempotency.js';
import { hmacUser } from '../crypto.js';
import { auditRange } from '../http/link.js';
import { toLearnerQuestion } from '../services/practice-service.js';
import { seedQuestions, buildBulkSeed } from '../seed.js';
import { sanitizeAssist } from '../services/feynman-reviewer.js';
import { requireRole, selfOrAdmin } from './guards.js';
import type { AppContext } from './context.js';

export function registerUsersRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  app.get('/api/users/:user_id/progress', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    return statsService.progress(user_id);
  });
  app.get('/api/users/:user_id/wrong-questions', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    return { questions: statsService.progress(user_id).wrongQuestions };
  });
  app.get('/api/users/:user_id/memory', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    return { memory: statsService.progress(user_id).memory };
  });
  app.get('/api/users/:user_id/preferences', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    const pref = preferences.get(user_id);
    return {
      user_id,
      push_enabled: pref ? pref.pushEnabled : true,
      push_time: pref ? pref.pushTime : config.scheduler.dailyTime,
      weekly_limit: pref ? pref.weeklyLimit : config.scheduler.weeklyLimitDefault,
      quiet_hours: pref ? pref.quietHours : null,
    };
  });
  app.put('/api/users/:user_id/preferences', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const body = (request.body ?? {}) as { push_enabled?: boolean; push_time?: string; weekly_limit?: number; quiet_hours?: string | null };
    const current = preferences.get(user_id);
    const pushEnabled = body.push_enabled ?? current?.pushEnabled ?? true;
    const pushTime = body.push_time ?? current?.pushTime ?? config.scheduler.dailyTime;
    const weeklyLimit = body.weekly_limit ?? current?.weeklyLimit ?? config.scheduler.weeklyLimitDefault;
    const quietHours = body.quiet_hours === undefined ? (current?.quietHours ?? null) : body.quiet_hours;
    if (typeof pushEnabled !== 'boolean') return reply.code(400).send({ error: 'push_enabled 必须为布尔值' });
    if (typeof pushTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(pushTime)) return reply.code(400).send({ error: 'push_time 格式应为 HH:mm' });
    if (!Number.isInteger(weeklyLimit) || weeklyLimit < 0 || weeklyLimit > 50) return reply.code(400).send({ error: 'weekly_limit 应为 0-50 整数' });
    if (quietHours !== null && (typeof quietHours !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(quietHours))) {
      return reply.code(400).send({ error: 'quiet_hours 格式应为 HH:mm-HH:mm' });
    }
    preferences.upsert({ userId: user_id, pushEnabled, pushTime, weeklyLimit, quietHours, updatedAt: config.clock.now().toISOString() });
    return { user_id, push_enabled: pushEnabled, push_time: pushTime, weekly_limit: weeklyLimit, quiet_hours: quietHours };
  });
  // DELETE: full v2 cascade + tombstone HMAC
  app.get('/api/users/:user_id/report-subscription', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    const sub = subscriptionRepo.get(user_id);
    if (!sub) return { user_id, frequency: 'weekly', enabled: false, subscribed: false, delivery: 'pending' };
    return { user_id, frequency: sub.frequency, enabled: sub.enabled, subscribed: true, delivery: 'pending' };
  });
  app.put('/api/users/:user_id/report-subscription', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const body = (request.body ?? {}) as { frequency?: string; enabled?: boolean };
    if (body.frequency !== undefined && !['weekly', 'monthly'].includes(body.frequency)) return reply.code(400).send({ error: 'frequency 应为 weekly|monthly' });
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return reply.code(400).send({ error: 'enabled 必须为布尔值' });
    const now = config.clock.now().toISOString();
    const cur = subscriptionRepo.get(user_id);
    const frequency = (body.frequency ?? cur?.frequency ?? 'weekly') as 'weekly' | 'monthly';
    const enabled = body.enabled ?? cur?.enabled ?? false;
    subscriptionRepo.upsert({ userId: user_id, frequency, enabled, createdAt: cur?.createdAt ?? now, updatedAt: now });
    audit.append(request.identity!.userId, 'user.report_subscription', user_id, { frequency, enabled }, now);
    return { user_id, frequency, enabled, subscribed: true, delivery: 'pending' };
  });
  app.delete('/api/users/:user_id/data', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const now = config.clock.now().toISOString();
    const actor = request.identity!;
    if (actor.userId !== user_id && actor.role === 'admin') {
      const guard = userService.assertCanDelete(user_id);
      if (!guard.ok) return reply.code(guard.status).send({ error: guard.error });
    } else if (actor.userId === user_id) {
      const guard = userService.assertCanDelete(user_id, true);
      if (!guard.ok) return reply.code(guard.status).send({ error: guard.error });
    }
    const wasDeleted = deleted.isDeleted(user_id);
    const unionRow = userRepo.get(user_id);
    if (unionRow?.unionId) unionHistory.record(hmacUser(config.tombstoneSalt, unionRow.unionId), 'deleted', now);
    // assist_jobs follow feynman submissions of this user
    for (const f of feynmanRepo.byUser(user_id)) assistJobs.deleteBySubmission(f.id);
    attempts.deleteByUser(user_id);
    memory.deleteByUser(user_id);
    rechecks.deleteByUser(user_id);
    checkins.deleteByUser(user_id);
    notificationLog.deleteByUser(user_id);
    subscriptionRepo.deleteByUser(user_id);
    feynmanRepo.deleteByUser(user_id);
    preferences.deleteByUser(user_id);
    examPasses.deleteByUser(user_id);
    draws.deleteByUser(user_id);
    feedbackRepo.deleteByUser(user_id);
    sessionRepo.deleteByUser(user_id);
    userRepo.delete(user_id);
    schedules.removeUserFromSchedules(user_id, now);
    db.prepare('DELETE FROM idempotency WHERE user_id = ?').run(user_id);
    if (!wasDeleted) {
      const alias = deleted.mark(user_id, now);
      audit.pseudonymizeUser(user_id, alias);
      audit.append(alias, 'user.data.delete', alias, { at: now }, now);
    }
    return reply.code(204).send();
  });
  app.post('/api/users/:user_id/restore', { preHandler: requireRole(['admin']) }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    const restored = deleted.restore(user_id);
    audit.append(request.identity!.userId, 'user.data.restore', user_id, { restored }, config.clock.now().toISOString());
    return { restored };
  });
  app.get('/api/users/:user_id/report', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const q = request.query as { from?: string; to?: string };
    const out = reportService.personalReport(user_id, { from: q.from, to: q.to });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    if (request.identity!.userId !== user_id && request.identity!.role === 'admin') {
      audit.append(request.identity!.userId, 'report.read', user_id, { report: 'personal', fields: 'report' }, config.clock.now().toISOString());
    }
    return out.value;
  });
  app.post('/api/users/register', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { union_id?: string; user_id?: string; role?: string };
    const r = userService.register({ unionId: body.union_id ?? '', userId: body.user_id, role: body.role });
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return reply.code(r.status ?? 201).send(r.value);
  });
  app.get('/api/users', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const q = request.query as { status?: string; role?: string; limit?: string; offset?: string };
    const limit = q.limit === undefined ? 100 : Number(q.limit);
    const offset = q.offset === undefined ? 0 : Number(q.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !Number.isInteger(offset) || offset < 0) return reply.code(400).send({ error: 'limit/offset 非法' });
    return userService.list({ status: q.status, role: q.role, limit, offset });
  });
  app.get('/api/users/:user_id', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const r = userService.get(user_id);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });
  app.put('/api/users/:user_id/role', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const body = (request.body ?? {}) as { role?: string };
    const r = userService.setRole(user_id, body.role ?? '', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });
  app.post('/api/users/:user_id/disable', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const r = userService.setStatus(user_id, 'disabled', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });
  app.post('/api/users/:user_id/enable', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const r = userService.setStatus(user_id, 'active', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });
  app.post('/api/auth/resolve', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { union_id?: string };
    const r = userService.resolveByUnion(body.union_id ?? '');
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });
  app.get('/api/users/stats', { preHandler: requireRole(['admin']) }, async () => userService.stats());
  app.post('/api/users/:user_id/merge', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const body = (request.body ?? {}) as { target_user_id?: string };
    const r = userService.merge(user_id, body.target_user_id ?? '', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });
  app.post('/api/auth/dingtalk/callback', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    if (!config.dingtalkOauthEnabled) return reply.code(404).send({ error: '未启用' });
    const body = (request.body ?? {}) as { code?: string; state?: string };
    const code = body.code ?? '';
    if (!code.startsWith('mock:') || code.length <= 5 || code.length > 70) return reply.code(400).send({ error: 'code 非法' });
    const unionId = code.slice(5);
    const nowIso = config.clock.now().toISOString();
    // 限流：每 admin 24h ≤100 次调用（按 audit 持久化计数）
    const since = new Date(config.clock.now().getTime() - 24 * 3600 * 1000).toISOString();
    const prior = audit.count({ action: 'auth.dingtalk.callback', actor: request.identity!.userId, fromIso: since });
    if (prior >= 100) return reply.code(429).send({ error: '回调调用次数已达上限' });
    const unionKey = hmacUser(config.tombstoneSalt, unionId).slice(0, 16);
    const hist = unionHistory.get(hmacUser(config.tombstoneSalt, unionId));
    if (hist === 'merged' || hist === 'deleted') {
      audit.append(request.identity!.userId, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status: hist }, nowIso);
      return reply.code(403).send({ error: hist === 'merged' ? 'account_merged' : 'account_deleted' });
    }
    let user = userRepo.getByUnion(unionId);
    if (!user) {
      const reg = userService.register({ unionId, role: 'learner' });
      if (!reg.ok) { audit.append(request.identity!.userId, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status: 'register_failed' }, nowIso); return reply.code(reg.status).send({ error: reg.error }); }
      user = userRepo.getByUnion(unionId)!;
      audit.append(request.identity!.userId, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status: 'registered' }, nowIso);
      return reply.code(201).send({ user_id: user.userId, role: user.role, status: user.status });
    }
    if (user.status === 'disabled') { audit.append(request.identity!.userId, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status: 'disabled' }, nowIso); return reply.code(403).send({ error: 'account_disabled' }); }
    if (user.status === 'merged') { audit.append(request.identity!.userId, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status: 'merged' }, nowIso); return reply.code(403).send({ error: 'account_merged' }); }
    if (user.status === 'deleted') { audit.append(request.identity!.userId, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status: 'deleted' }, nowIso); return reply.code(403).send({ error: 'account_deleted' }); }
    audit.append(request.identity!.userId, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status: 'active' }, nowIso);
    return { user_id: user.userId, role: user.role, status: user.status };
  });

}
