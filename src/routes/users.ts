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
import { withCtx, type AppContext } from './context.js';

export function registerUsersRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  app.get('/api/users/:user_id/progress', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleGetApiUsersByuserIdProgress));
  app.get('/api/users/:user_id/wrong-questions', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleGetApiUsersByuserIdWrongQuestions));
  app.get('/api/users/:user_id/memory', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleGetApiUsersByuserIdMemory));
  app.get('/api/users/:user_id/preferences', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleGetApiUsersByuserIdPreferences));
  app.put('/api/users/:user_id/preferences', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handlePutApiUsersByuserIdPreferences));
  // DELETE: full v2 cascade + tombstone HMAC
  app.get('/api/users/:user_id/report-subscription', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleGetApiUsersByuserIdReportSubscription));
  app.put('/api/users/:user_id/report-subscription', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handlePutApiUsersByuserIdReportSubscription));
  app.delete('/api/users/:user_id/data', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleDeleteApiUsersByuserIdData));
  app.post('/api/users/:user_id/restore', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiUsersByuserIdRestore));
  app.get('/api/users/:user_id/report', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleGetApiUsersByuserIdReport));
  app.post('/api/users/register', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiUsersRegister));
  app.get('/api/users', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiUsers));
  app.get('/api/users/:user_id', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiUsersByuserId));
  app.put('/api/users/:user_id/role', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePutApiUsersByuserIdRole));
  app.post('/api/users/:user_id/disable', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiUsersByuserIdDisable));
  app.post('/api/users/:user_id/enable', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiUsersByuserIdEnable));
  app.post('/api/auth/resolve', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiAuthResolve));
  app.get('/api/users/stats', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiUsersStats));
  app.post('/api/users/:user_id/merge', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiUsersByuserIdMerge));
  app.post('/api/auth/dingtalk/callback', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiAuthDingtalkCallback));

}

async function handleGetApiUsersByuserIdProgress(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    return statsService.progress(user_id);
  }

async function handleGetApiUsersByuserIdWrongQuestions(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    return { questions: statsService.progress(user_id).wrongQuestions };
  }

async function handleGetApiUsersByuserIdMemory(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    return { memory: statsService.progress(user_id).memory };
  }

async function handleGetApiUsersByuserIdPreferences(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const pref = preferences.get(user_id);
    return {
      user_id,
      push_enabled: pref ? pref.pushEnabled : true,
      push_time: pref ? pref.pushTime : config.scheduler.dailyTime,
      weekly_limit: pref ? pref.weeklyLimit : config.scheduler.weeklyLimitDefault,
      quiet_hours: pref ? pref.quietHours : null,
    };
  }

async function handlePutApiUsersByuserIdPreferences(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, preferences } = ctx;
  const { user_id } = request.params as { user_id: string };
  const body = (request.body ?? {}) as { push_enabled?: boolean; push_time?: string; weekly_limit?: number; quiet_hours?: string | null };
  const prefs = mergeUserPreferences(preferences.get(user_id), body, config);
  const error = preferenceValidationError(prefs);
  if (error) return reply.code(400).send({ error });
  preferences.upsert({ userId: user_id, ...prefs, updatedAt: config.clock.now().toISOString() });
  return { user_id, push_enabled: prefs.pushEnabled, push_time: prefs.pushTime, weekly_limit: prefs.weeklyLimit, quiet_hours: prefs.quietHours };
}

async function handleGetApiUsersByuserIdReportSubscription(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const sub = subscriptionRepo.get(user_id);
    if (!sub) return { user_id, frequency: 'weekly', enabled: false, subscribed: false, delivery: 'pending' };
    return { user_id, frequency: sub.frequency, enabled: sub.enabled, subscribed: true, delivery: 'pending' };
  }

async function handlePutApiUsersByuserIdReportSubscription(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, subscriptionRepo, audit } = ctx;
  const { user_id } = request.params as { user_id: string };
  const body = (request.body ?? {}) as { frequency?: string; enabled?: boolean };
  const error = subscriptionValidationError(body);
  if (error) return reply.code(400).send({ error });
  const now = config.clock.now().toISOString();
  const cur = subscriptionRepo.get(user_id);
  const update = resolveSubscriptionUpdate(cur, body);
  subscriptionRepo.upsert({ userId: user_id, ...update, createdAt: cur?.createdAt ?? now, updatedAt: now });
  audit.append(request.identity!.userId, 'user.report_subscription', user_id, update, now);
  return { user_id, ...update, subscribed: true, delivery: 'pending' };
}

async function handleDeleteApiUsersByuserIdData(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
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
  }

async function handlePostApiUsersByuserIdRestore(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const restored = deleted.restore(user_id);
    audit.append(request.identity!.userId, 'user.data.restore', user_id, { restored }, config.clock.now().toISOString());
    return { restored };
  }

async function handleGetApiUsersByuserIdReport(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const q = request.query as { from?: string; to?: string };
    const out = reportService.personalReport(user_id, { from: q.from, to: q.to });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    if (request.identity!.userId !== user_id && request.identity!.role === 'admin') {
      audit.append(request.identity!.userId, 'report.read', user_id, { report: 'personal', fields: 'report' }, config.clock.now().toISOString());
    }
    return out.value;
  }

async function handlePostApiUsersRegister(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const body = (request.body ?? {}) as { union_id?: string; user_id?: string; role?: string };
    const r = userService.register({ unionId: body.union_id ?? '', userId: body.user_id, role: body.role });
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return reply.code(r.status ?? 201).send(r.value);
  }

async function handleGetApiUsers(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { status?: string; role?: string; limit?: string; offset?: string };
    const limit = q.limit === undefined ? 100 : Number(q.limit);
    const offset = q.offset === undefined ? 0 : Number(q.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !Number.isInteger(offset) || offset < 0) return reply.code(400).send({ error: 'limit/offset 非法' });
    return userService.list({ status: q.status, role: q.role, limit, offset });
  }

async function handleGetApiUsersByuserId(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const r = userService.get(user_id);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  }

async function handlePutApiUsersByuserIdRole(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const body = (request.body ?? {}) as { role?: string };
    const r = userService.setRole(user_id, body.role ?? '', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  }

async function handlePostApiUsersByuserIdDisable(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const r = userService.setStatus(user_id, 'disabled', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  }

async function handlePostApiUsersByuserIdEnable(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const r = userService.setStatus(user_id, 'active', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  }

async function handlePostApiAuthResolve(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const body = (request.body ?? {}) as { union_id?: string };
    const r = userService.resolveByUnion(body.union_id ?? '');
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  }

async function handleGetApiUsersStats(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return userService.stats();
}

async function handlePostApiUsersByuserIdMerge(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    const body = (request.body ?? {}) as { target_user_id?: string };
    const r = userService.merge(user_id, body.target_user_id ?? '', request.identity!.userId);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  }

async function handlePostApiAuthDingtalkCallback(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, audit, unionHistory, userRepo, userService } = ctx;
  if (!config.dingtalkOauthEnabled) return reply.code(404).send({ error: '未启用' });
  const body = (request.body ?? {}) as { code?: string; state?: string };
  const unionId = parseMockCallbackCode(body.code);
  if (!unionId) return reply.code(400).send({ error: 'code 非法' });
  const nowIso = config.clock.now().toISOString();
  const actor = request.identity!.userId;
  const since = new Date(config.clock.now().getTime() - 24 * 3600 * 1000).toISOString();
  if (audit.count({ action: 'auth.dingtalk.callback', actor, fromIso: since }) >= 100) return reply.code(429).send({ error: '回调调用次数已达上限' });
  const unionKey = hmacUser(config.tombstoneSalt, unionId).slice(0, 16);
  const hist = unionHistory.get(hmacUser(config.tombstoneSalt, unionId));
  const histError = terminalHistoryError(hist);
  if (histError) {
    appendCallbackAudit(audit, actor, unionKey, hist!, nowIso);
    return reply.code(403).send({ error: histError });
  }
  let user = userRepo.getByUnion(unionId);
  if (!user) {
    const reg = userService.register({ unionId, role: 'learner' });
    if (!reg.ok) {
      appendCallbackAudit(audit, actor, unionKey, 'register_failed', nowIso);
      return reply.code(reg.status).send({ error: reg.error });
    }
    user = userRepo.getByUnion(unionId)!;
    appendCallbackAudit(audit, actor, unionKey, 'registered', nowIso);
    return reply.code(201).send({ user_id: user.userId, role: user.role, status: user.status });
  }
  const statusError = accountStatusError(user.status);
  if (statusError) {
    appendCallbackAudit(audit, actor, unionKey, user.status, nowIso);
    return reply.code(403).send({ error: statusError });
  }
  appendCallbackAudit(audit, actor, unionKey, 'active', nowIso);
  return { user_id: user.userId, role: user.role, status: user.status };
}

function mergeUserPreferences(
  current: { pushEnabled: boolean; pushTime: string; weeklyLimit: number; quietHours: string | null } | undefined,
  body: { push_enabled?: boolean; push_time?: string; weekly_limit?: number; quiet_hours?: string | null },
  config: AppContext['config'],
) {
  return {
    pushEnabled: body.push_enabled ?? current?.pushEnabled ?? true,
    pushTime: body.push_time ?? current?.pushTime ?? config.scheduler.dailyTime,
    weeklyLimit: body.weekly_limit ?? current?.weeklyLimit ?? config.scheduler.weeklyLimitDefault,
    quietHours: body.quiet_hours === undefined ? (current?.quietHours ?? null) : body.quiet_hours,
  };
}

function validQuietHours(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  return /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function preferenceValidationError(p: { pushEnabled: unknown; pushTime: unknown; weeklyLimit: unknown; quietHours: unknown }): string | null {
  if (typeof p.pushEnabled !== 'boolean') return 'push_enabled 必须为布尔值';
  if (typeof p.pushTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.pushTime)) return 'push_time 格式应为 HH:mm';
  if (!Number.isInteger(p.weeklyLimit) || (p.weeklyLimit as number) < 0 || (p.weeklyLimit as number) > 50) return 'weekly_limit 应为 0-50 整数';
  if (!validQuietHours(p.quietHours)) return 'quiet_hours 格式应为 HH:mm-HH:mm';
  return null;
}

function subscriptionValidationError(body: { frequency?: string; enabled?: boolean }): string | null {
  if (body.frequency !== undefined && !['weekly', 'monthly'].includes(body.frequency)) return 'frequency 应为 weekly|monthly';
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return 'enabled 必须为布尔值';
  return null;
}

function resolveSubscriptionUpdate(
  current: { frequency: string; enabled: boolean; createdAt: string } | undefined,
  body: { frequency?: string; enabled?: boolean },
) {
  const frequency = (body.frequency ?? current?.frequency ?? 'weekly') as 'weekly' | 'monthly';
  const enabled = body.enabled ?? current?.enabled ?? false;
  return { frequency, enabled };
}

function parseMockCallbackCode(code: string | undefined): string | null {
  if (!code || !code.startsWith('mock:') || code.length <= 5 || code.length > 70) return null;
  return code.slice(5);
}

function terminalHistoryError(history: string | undefined): string | null {
  if (history === 'merged') return 'account_merged';
  if (history === 'deleted') return 'account_deleted';
  return null;
}

const ACCOUNT_STATUS_ERRORS: Record<string, string> = {
  disabled: 'account_disabled',
  merged: 'account_merged',
  deleted: 'account_deleted',
};

function accountStatusError(status: string): string | null {
  return ACCOUNT_STATUS_ERRORS[status] ?? null;
}

function appendCallbackAudit(audit: AppContext['audit'], actor: string, unionKey: string, status: string, nowIso: string): void {
  audit.append(actor, 'auth.dingtalk.callback', 'oauth', { union_key: unionKey, status }, nowIso);
}


