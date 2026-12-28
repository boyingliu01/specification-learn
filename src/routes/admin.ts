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
import type { AppContext } from './context.js';

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  app.get('/api/stats/forgetting-curve', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const q = request.query as { from?: string; to?: string };
    const out = reportService.forgettingCurve({ from: q.from, to: q.to });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return out.value;
  });
  app.get('/api/stats/weaknesses', { preHandler: requireRole(['admin']) }, async (request) => {
    const q = request.query as { limit?: string };
    return reportService.weaknesses({ limit: q.limit === undefined ? undefined : Number(q.limit) });
  });
  app.get('/api/stats/report', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const q = request.query as { month?: string; format?: string };
    const out = reportService.orgReport(q.month, q.format ?? 'json', request.identity!.userId);
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    if (q.format === 'csv') return reply.type('text/csv; charset=utf-8').send(out.value);
    return out.value;
  });
  app.get('/api/admin/overview', { preHandler: requireRole(['admin']) }, async () => {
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
  });
  app.post('/api/admin/maintenance/cleanup', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { retention_days?: number; audit_retention_days?: number; dry_run?: boolean };
    const out = maintenanceService.cleanup({ retention_days: body.retention_days, audit_retention_days: body.audit_retention_days, dry_run: body.dry_run, actor: request.identity!.userId });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return out.value;
  });
  app.get('/api/admin/maintenance/stats', { preHandler: requireRole(['admin']) }, async () => maintenanceService.stats());
  app.get('/api/stats/difficulty', { preHandler: requireRole(['admin']) }, async () => {
    const published = questions.list({ status: 'published' });
    const total = published.length;
    const levels = [1, 2, 3].map((d) => {
      const n = published.filter((q) => q.difficulty === d).length;
      return { difficulty: d, questions: n, percent: total === 0 ? 0 : Math.round((n / total) * 10000) / 10000 };
    });
    return { levels: total === 0 ? [] : levels };
  });
  app.get('/api/stats/recheck', { preHandler: requireRole(['admin']) }, async (request) => {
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
  });
  app.get('/api/stats/overview', { preHandler: requireRole(['admin']) }, async () => statsService.overview());
  app.get('/api/stats/dimensions', { preHandler: requireRole(['admin']) }, async () => ({ dimensions: statsService.dimensions() }));
  app.get('/api/stats/must-know', { preHandler: requireRole(['admin']) }, async () => statsService.mustKnow());
  app.get('/api/stats/hardest', { preHandler: requireRole(['admin']) }, async () => ({ hardest: statsService.hardest() }));
  app.get('/api/admin/audit/export', { preHandler: requireRole(['admin']) }, async (request, reply) => {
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
  });
  app.get('/api/admin/audit', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const q = request.query as { limit?: string; action?: string; actor?: string; target?: string; from?: string; to?: string };
    const rawLimit = q.limit === undefined ? 100 : Number(q.limit);
    if (q.limit !== undefined && (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 500)) {
      return reply.code(400).send({ error: 'limit 应为 1-500 的整数' });
    }
    const { fromIso, toIsoExclusive, error } = auditRange(config, q.from, q.to);
    if (error) return reply.code(400).send({ error });
    const entries = audit.list(rawLimit, { action: q.action, actor: q.actor, target: q.target, fromIso, toIsoExclusive });
    return { entries };
  });
  app.post('/api/notifications/send', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { user_id?: string; user_ids?: string[]; audience?: string; kind?: string; title?: string; body?: string; link?: string };
    const kind = body.kind as 'daily' | 'recheck' | 'reminder' | 'system' | undefined;
    if (!kind || !['daily', 'recheck', 'reminder', 'system'].includes(kind)) return reply.code(400).send({ error: 'kind 非法' });
    const users = Array.isArray(body.user_ids) ? body.user_ids : body.user_id ? [body.user_id] : [];
    if (users.length === 0 && body.audience === 'all') {
      const all = preferences.all().map((p) => p.userId);
      for (const u of all) {
        const out = await notifications.send({ userId: u, kind, title: body.title ?? '', body: body.body ?? '', link: body.link }, { actor: request.identity!.userId });
        if (out.status === 'failed' && out.error && (out.error.includes('link') || out.error.includes('title') || out.error.includes('body'))) {
          return reply.code(400).send({ error: out.error });
        }
      }
      return { audience: 'all', sent_to: all.length };
    }
    if (users.length === 0) return reply.code(400).send({ error: 'user_id/user_ids 必填' });
    const results = [];
    for (const u of users) {
      const out = await notifications.send({ userId: u, kind, title: body.title ?? '', body: body.body ?? '', link: body.link }, { actor: request.identity!.userId });
      if (out.status === 'failed' && out.error && ['title', 'body', 'link', 'kind', 'user_id'].some((k) => out.error!.includes(k))) {
        return reply.code(400).send({ error: out.error });
      }
      results.push({ user_id: u, ...out });
    }
    return { results };
  });
  app.get('/api/notifications/log', { preHandler: requireRole(['admin']) }, async (request) => {
    const q = request.query as { user_id?: string; limit?: string };
    const limit = Math.min(500, Math.max(1, Number(q.limit ?? 100)));
    if (q.user_id) return { log: notificationLog.byUser(q.user_id, limit) };
    return { log: notificationLog.byUser('', limit) };
  });
  app.get('/api/scheduler/status', { preHandler: requireRole(['admin']) }, async function schedulerStatus() { return scheduler.status(); });
  app.post('/api/scheduler/run', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { task?: string; dry_run?: boolean };
    const task = body.task ?? 'all';
    if (task === 'cleanup') {
      const now = config.clock.now();
      const localDate = businessDate(now, config.timezone);
      if ((body.dry_run as boolean | undefined) === true) {
        const out = maintenanceService.cleanup({
          retention_days: config.maintenanceRetentionDays, audit_retention_days: config.auditRetentionDays,
          dry_run: true, actor: request.identity!.userId,
        });
        if (!out.ok) return reply.code(out.status).send({ error: out.error });
        return { task: 'cleanup', dry_run: true, deleted: out.value.deleted, skipped: false };
      }
      const lease = new Date(now.getTime() + config.scheduler.leaseSeconds * 1000).toISOString();
      const claimed = schedulerRuns.claim('cleanup', localDate, now.toISOString(), lease);
      if (!claimed) return { task: 'cleanup', skipped: true, reason: schedulerRuns.get('cleanup', localDate)?.status === 'success' ? 'done' : 'in_flight' };
      try {
        const out = maintenanceService.cleanup({
          retention_days: config.maintenanceRetentionDays, audit_retention_days: config.auditRetentionDays,
          dry_run: body.dry_run === true, actor: request.identity!.userId,
        });
        if (!out.ok) { schedulerRuns.finish('cleanup', localDate, 'failed', out, config.clock.now().toISOString()); return reply.code(out.status).send({ error: out.error }); }
        schedulerRuns.finish('cleanup', localDate, 'success', out.value, config.clock.now().toISOString());
        return { task: 'cleanup', dry_run: out.value.dry_run, deleted: out.value.deleted, skipped: false };
      } catch (e) {
        schedulerRuns.finish('cleanup', localDate, 'failed', { error: (e as Error).message }, config.clock.now().toISOString());
        throw e;
      }
    }
    let result: RunResult | RunResult[];
    if (!['daily', 'due', 'recheck', 'cleanup', 'weekly', 'all'].includes(task)) return reply.code(400).send({ error: 'task 非法' });
    if (task === 'daily') result = await scheduler.runDaily();
    else if (task === 'due') result = await scheduler.runDue();
    else if (task === 'recheck') result = await scheduler.runRecheck();
    else if (task === 'weekly') result = await scheduler.runWeekly();
    else if (task === 'all') result = await scheduler.runAll();
    else return reply.code(400).send({ error: 'task 非法' });
    return { result };
  });
  app.get('/api/admin/dashboard', { preHandler: requireRole(['admin']) }, async () => {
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
  });

}
