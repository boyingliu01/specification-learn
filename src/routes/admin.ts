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
import type { RunResult } from '../scheduler/scheduler.js';
import { APP_VERSION } from '../version.js';
import { withCtx, type AppContext } from './context.js';

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  app.get('/api/stats/forgetting-curve', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsForgettingCurve));
  app.get('/api/stats/weaknesses', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsWeaknesses));
  app.get('/api/stats/report', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsReport));
  app.get('/api/admin/overview', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiAdminOverview));
  app.post('/api/admin/maintenance/cleanup', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiAdminMaintenanceCleanup));
  app.get('/api/admin/maintenance/stats', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiAdminMaintenanceStats));
  app.get('/api/stats/difficulty', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsDifficulty));
  app.get('/api/stats/recheck', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsRecheck));
  app.get('/api/stats/overview', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsOverview));
  app.get('/api/stats/dimensions', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsDimensions));
  app.get('/api/stats/must-know', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsMustKnow));
  app.get('/api/stats/hardest', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiStatsHardest));
  app.get('/api/admin/audit/export', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiAdminAuditExport));
  app.get('/api/admin/audit', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiAdminAudit));
  app.post('/api/notifications/send', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiNotificationsSend));
  app.get('/api/notifications/log', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiNotificationsLog));
  app.get('/api/scheduler/status', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiSchedulerStatus));
  app.get('/api/metrics', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiMetrics));
  app.post('/api/scheduler/run', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiSchedulerRun));
  app.get('/api/admin/dashboard', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiAdminDashboard));

}

async function handleGetApiStatsForgettingCurve(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { from?: string; to?: string };
    const out = reportService.forgettingCurve({ from: q.from, to: q.to });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return out.value;
  }

async function handleGetApiStatsWeaknesses(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { limit?: string };
    return reportService.weaknesses({ limit: q.limit === undefined ? undefined : Number(q.limit) });
  }

async function handleGetApiStatsReport(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { month?: string; format?: string };
    const out = reportService.orgReport(q.month, q.format ?? 'json', request.identity!.userId);
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    if (q.format === 'csv') return reply.type('text/csv; charset=utf-8').send(out.value);
    return out.value;
  }

async function handleGetApiAdminOverview(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const latestRun = schedulerRuns.list(1)[0];
    return {
      users: userRepo.count(),
      questions: questions.list().length,
      attempts: attempts.all().length,
      open_feedback: feedbackRepo.queue('open', 1).length,
      pending_feynman: feynmanRepo.reviewQueue(1000).length,
      last_scheduler: latestRun ? { task: latestRun.task, status: latestRun.status, local_date: latestRun.localDate, finished_at: latestRun.finishedAt } : null,
      recent_audit: audit.count(),
    };
  }

async function handlePostApiAdminMaintenanceCleanup(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const body = (request.body ?? {}) as { retention_days?: number; audit_retention_days?: number; dry_run?: boolean };
    const out = maintenanceService.cleanup({ retention_days: body.retention_days, audit_retention_days: body.audit_retention_days, dry_run: body.dry_run, actor: request.identity!.userId });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return out.value;
  }

async function handleGetApiAdminMaintenanceStats(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return maintenanceService.stats();
}

async function handleGetApiStatsDifficulty(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const published = questions.list({ status: 'published' });
    const total = published.length;
    const levels = [1, 2, 3].map((d) => {
      const n = published.filter((q) => q.difficulty === d).length;
      return { difficulty: d, questions: n, percent: total === 0 ? 0 : Math.round((n / total) * 10000) / 10000 };
    });
    return { levels: total === 0 ? [] : levels };
  }

async function handleGetApiStatsRecheck(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { months?: string };
    const months = Math.min(36, Math.max(1, Number(q.months ?? 6)));
    const now = config.clock.now();
    const k = config.limits.aggregateMinUsers;
    const out: any[] = [];
    for (let i = months - 1; i >= 0; i -= 1) {
      const d = new Date(now.getTime());
      d.setUTCMonth(d.getUTCMonth() - i);
      const month = businessDate(d, config.timezone).slice(0, 7);
      const rows = db.prepare('SELECT user_id, status FROM exam_draw WHERE local_month = ?').all(month) as { user_id: string; status: string }[];
      const draws = rows.length;
      const users = new Set(rows.map((r) => r.user_id)).size;
      if (users < k && draws > 0) { out.push({ month, suppressed: true }); continue; }
      const completed = rows.filter((r) => r.status === 'completed').length;
      const failed = rows.filter((r) => r.status === 'failed').length;
      const invalid = rows.filter((r) => r.status === 'invalid').length;
      const pending = rows.filter((r) => r.status === 'pending').length;
      out.push({ month, draws, completed, failed, invalid, pending, passRate: completed + failed === 0 ? null : Math.round((completed / (completed + failed)) * 10000) / 10000 });
    }
    return { months: out };
  }

async function handleGetApiStatsOverview(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return statsService.overview();
}

async function handleGetApiStatsDimensions(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return ({ dimensions: statsService.dimensions() });
}

async function handleGetApiStatsMustKnow(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return statsService.mustKnow();
}

async function handleGetApiStatsHardest(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return ({ hardest: statsService.hardest() });
}

async function handleGetApiAdminAuditExport(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { action?: string; actor?: string; target?: string; from?: string; to?: string };
    const { fromIso, toIsoExclusive, error } = auditRange(config, q.from, q.to);
    if (error) return reply.code(400).send({ error });
    const entries = audit.list(5000, { action: q.action, actor: q.actor, target: q.target, fromIso, toIsoExclusive });
    const csvCell = (v: unknown) => {
      let t = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
      if (/[",\n\r]/.test(t)) t = `"${t.replace(/"/g, '""')}"`;
      return t;
    };
    const header = 'id,actor,action,target,detail,created_at';
    const lines = [header, ...entries.map((e) => [e.id, e.actor, e.action, e.target, JSON.stringify(e.detail), e.createdAt].map(csvCell).join(','))];
    const csv = '\ufeff' + lines.join('\r\n') + '\r\n';
    audit.append(request.identity!.userId, 'audit.export', 'audit', { rows: entries.length, format: 'csv' }, config.clock.now().toISOString());
    return reply.type('text/csv; charset=utf-8').send(csv);
  }

async function handleGetApiAdminAudit(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { limit?: string; action?: string; actor?: string; target?: string; from?: string; to?: string };
    const rawLimit = q.limit === undefined ? 100 : Number(q.limit);
    if (q.limit !== undefined && (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 500)) {
      return reply.code(400).send({ error: 'limit 应为 1-500 的整数' });
    }
    const { fromIso, toIsoExclusive, error } = auditRange(config, q.from, q.to);
    if (error) return reply.code(400).send({ error });
    const entries = audit.list(rawLimit, { action: q.action, actor: q.actor, target: q.target, fromIso, toIsoExclusive });
    return { entries };
  }

async function handlePostApiNotificationsSend(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const body = (request.body ?? {}) as { user_id?: string; user_ids?: string[]; audience?: string; kind?: string; title?: string; body?: string; link?: string };
  const kind = notificationKindOf(body.kind);
  if (!kind) return reply.code(400).send({ error: 'kind 非法' });
  const users = notificationRecipients(body);
  if (users.length === 0 && body.audience === 'all') {
    const sent = await sendAudienceNotification(ctx, request.identity!.userId, kind, body);
    if (sent.error) return reply.code(400).send({ error: sent.error });
    return { audience: 'all', sent_to: sent.sentTo };
  }
  if (users.length === 0) return reply.code(400).send({ error: 'user_id/user_ids 必填' });
  const sent = await sendUserNotifications(ctx, request.identity!.userId, users, kind, body);
  if (sent.error) return reply.code(400).send({ error: sent.error });
  return { results: sent.results };
}

async function handleGetApiNotificationsLog(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { user_id?: string; limit?: string };
    const limit = Math.min(500, Math.max(1, Number(q.limit ?? 100)));
    if (q.user_id) return { log: notificationLog.byUser(q.user_id, limit) };
    return { log: notificationLog.byUser('', limit) };
  }

async function handleGetApiSchedulerStatus(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx; return scheduler.status(); }

async function handlePostApiSchedulerRun(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const body = (request.body ?? {}) as { task?: string; dry_run?: boolean };
  const task = body.task ?? 'all';
  if (task === 'cleanup') return runManualCleanupTask(ctx, request, reply, body.dry_run === true);
  if (!['daily', 'due', 'recheck', 'cleanup', 'weekly', 'backup', 'all'].includes(task)) return reply.code(400).send({ error: 'task 非法' });
  const result = await dispatchSchedulerTask(ctx.scheduler, task);
  if (!result) return reply.code(400).send({ error: 'task 非法' });
  return { result };
}

async function handleGetApiAdminDashboard(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const latestRun = schedulerRuns.list(1)[0];
    return {
      users: userRepo.count(),
      questions: questions.list().length,
      attempts: attempts.all().length,
      open_feedback: feedbackRepo.queue('open', 1).length,
      pending_feynman: feynmanRepo.reviewQueue(1000).length,
      last_scheduler: latestRun ? { task: latestRun.task, status: latestRun.status, local_date: latestRun.localDate, finished_at: latestRun.finishedAt } : null,
      recent_audit: audit.count(),
      must_know: statsService.mustKnow(),
    };
  }

type NotificationKind = 'daily' | 'recheck' | 'reminder' | 'system';

function notificationKindOf(raw: unknown): NotificationKind | null {
  const kind = raw as NotificationKind | undefined;
  if (!kind || !['daily', 'recheck', 'reminder', 'system'].includes(kind)) return null;
  return kind;
}

function notificationRecipients(body: { user_id?: string; user_ids?: string[] }): string[] {
  if (Array.isArray(body.user_ids)) return body.user_ids;
  return body.user_id ? [body.user_id] : [];
}

function isAudienceDeliveryError(out: { status: string; error?: string }): boolean {
  if (out.status !== 'failed' || !out.error) return false;
  return out.error.includes('link') || out.error.includes('title') || out.error.includes('body');
}

function isUserDeliveryError(out: { status: string; error?: string }): boolean {
  if (out.status !== 'failed' || !out.error) return false;
  return ['title', 'body', 'link', 'kind', 'user_id'].some((k) => out.error!.includes(k));
}

async function sendAudienceNotification(
  ctx: AppContext,
  actor: string,
  kind: NotificationKind,
  body: { title?: string; body?: string; link?: string },
): Promise<{ error?: string; sentTo?: number }> {
  const all = ctx.preferences.all().map((p) => p.userId);
  for (const userId of all) {
    const out = await ctx.notifications.send({ userId, kind, title: body.title ?? '', body: body.body ?? '', link: body.link }, { actor });
    if (isAudienceDeliveryError(out)) return { error: out.error };
  }
  return { sentTo: all.length };
}

async function sendUserNotifications(
  ctx: AppContext,
  actor: string,
  users: string[],
  kind: NotificationKind,
  body: { title?: string; body?: string; link?: string },
): Promise<{ error?: string; results?: unknown[] }> {
  const results: unknown[] = [];
  for (const userId of users) {
    const out = await ctx.notifications.send({ userId, kind, title: body.title ?? '', body: body.body ?? '', link: body.link }, { actor });
    if (isUserDeliveryError(out)) return { error: out.error };
    results.push({ user_id: userId, ...out });
  }
  return { results };
}

async function runManualCleanupTask(
  ctx: AppContext,
  request: FastifyRequest,
  reply: FastifyReply,
  dryRun: boolean,
): Promise<unknown> {
  const { config, schedulerRuns, maintenanceService } = ctx;
  const now = config.clock.now();
  const localDate = businessDate(now, config.timezone);
  if (dryRun) {
    const dry = maintenanceService.cleanup({
      retention_days: config.maintenanceRetentionDays, audit_retention_days: config.auditRetentionDays,
      dry_run: true, actor: request.identity!.userId,
    });
    if (!dry.ok) return reply.code(dry.status).send({ error: dry.error });
    return { task: 'cleanup', dry_run: true, deleted: dry.value.deleted, skipped: false };
  }
  const lease = new Date(now.getTime() + config.scheduler.leaseSeconds * 1000).toISOString();
  const claimed = schedulerRuns.claim('cleanup', localDate, now.toISOString(), lease);
  if (!claimed) return { task: 'cleanup', skipped: true, reason: schedulerRuns.get('cleanup', localDate)?.status === 'success' ? 'done' : 'in_flight' };
  try {
    const out = maintenanceService.cleanup({
      retention_days: config.maintenanceRetentionDays, audit_retention_days: config.auditRetentionDays,
      dry_run: false, actor: request.identity!.userId,
    });
    if (!out.ok) {
      schedulerRuns.finish('cleanup', localDate, 'failed', out, config.clock.now().toISOString());
      return reply.code(out.status).send({ error: out.error });
    }
    schedulerRuns.finish('cleanup', localDate, 'success', out.value, config.clock.now().toISOString());
    return { task: 'cleanup', dry_run: out.value.dry_run, deleted: out.value.deleted, skipped: false };
  } catch (e) {
    schedulerRuns.finish('cleanup', localDate, 'failed', { error: (e as Error).message }, config.clock.now().toISOString());
    throw e;
  }
}

async function dispatchSchedulerTask(scheduler: AppContext['scheduler'], task: string): Promise<RunResult | RunResult[] | null> {
  if (task === 'daily') return scheduler.runDaily();
  if (task === 'due') return scheduler.runDue();
  if (task === 'recheck') return scheduler.runRecheck();
  if (task === 'weekly') return scheduler.runWeekly();
  if (task === 'backup') return scheduler.runBackup();
  if (task === 'all') return scheduler.runAll();
  return null;
}

async function handleGetApiMetrics(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  return reply.type('text/plain; version=0.0.4; charset=utf-8').send(renderMetrics(ctx));
}

function renderMetrics(ctx: AppContext): string {
  const now = ctx.config.clock.now();
  const questions = ctx.questions.list();
  const published = questions.filter((q) => q.status === 'published').length;
  const failed = ctx.db.prepare("SELECT COUNT(*) AS c FROM notification_log WHERE status = 'failed'").get() as { c: number };
  const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const failed24 = ctx.db.prepare("SELECT COUNT(*) AS c FROM notification_log WHERE status = 'failed' AND created_at >= ?").get(since) as { c: number };
  const runs = ctx.db.prepare('SELECT COUNT(*) AS c FROM scheduler_runs').get() as { c: number };
  const lines = metricCoreLines(ctx, questions.length, published, failed.c, failed24.c, runs.c);
  const lastRun = ctx.schedulerRuns.list(1)[0];
  if (lastRun) {
    const finished = lastRun.finishedAt ? Date.parse(lastRun.finishedAt) : NaN;
    const ts = Number.isFinite(finished) ? finished / 1000 : 0;
    lines.push('# TYPE learn_scheduler_last_run_timestamp_seconds gauge');
    lines.push(`learn_scheduler_last_run_timestamp_seconds{task="${lastRun.task}",status="${lastRun.status}"} ${ts}`);
    lines.push(`learn_scheduler_last_run_failed{task="${lastRun.task}"} ${lastRun.status === 'failed' ? 1 : 0}`);
  }
  return lines.join('\n') + '\n';
}

function metricCoreLines(ctx: AppContext, questions: number, published: number, failed: number, failed24: number, runs: number): string[] {
  return [
    '# HELP learn_up Whether the service process is running.',
    '# TYPE learn_up gauge',
    'learn_up 1',
    `learn_build_info{version="${APP_VERSION}"} 1`,
    '# TYPE learn_http_requests_total counter',
    `learn_http_requests_total ${ctx.metrics.requests}`,
    '# TYPE learn_http_errors_total counter',
    `learn_http_errors_total ${ctx.metrics.errors}`,
    '# TYPE learn_users_total gauge',
    `learn_users_total ${ctx.userRepo.count()}`,
    '# TYPE learn_questions_total gauge',
    `learn_questions_total ${questions}`,
    '# TYPE learn_questions_published_total gauge',
    `learn_questions_published_total ${published}`,
    '# TYPE learn_attempts_total gauge',
    `learn_attempts_total ${ctx.attempts.all().length}`,
    '# TYPE learn_feedback_open_total gauge',
    `learn_feedback_open_total ${ctx.feedbackRepo.queue('open', 1).length}`,
    '# TYPE learn_feynman_pending_total gauge',
    `learn_feynman_pending_total ${ctx.feynmanRepo.reviewQueue(1000).length}`,
    '# TYPE learn_audit_entries_total gauge',
    `learn_audit_entries_total ${ctx.audit.count()}`,
    '# TYPE learn_notifications_failed_total counter',
    `learn_notifications_failed_total ${failed}`,
    '# TYPE learn_notifications_failed_24h gauge',
    `learn_notifications_failed_24h ${failed24}`,
    '# TYPE learn_scheduler_runs_total counter',
    `learn_scheduler_runs_total ${runs}`,
    '# TYPE learn_process_uptime_seconds gauge',
    `learn_process_uptime_seconds ${process.uptime()}`,
    '# TYPE learn_process_resident_memory_bytes gauge',
    `learn_process_resident_memory_bytes ${process.memoryUsage().rss}`,
  ];
}
