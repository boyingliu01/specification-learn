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

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  // ---------- Auth (embedded browser login) + /api/me ----------

  app.get('/auth/config', withCtx(ctx, handleGetAuthConfig));
  app.get('/auth/login', withCtx(ctx, handleGetAuthLogin));
  app.get('/auth/dev-login', withCtx(ctx, handleGetAuthDevLogin));
  app.get('/auth/callback', withCtx(ctx, handleGetAuthCallback));
  app.get('/auth/logout', withCtx(ctx, handleGetAuthLogout));
  app.get('/api/me', withCtx(ctx, handleGetApiMe));

}

async function handleGetAuthConfig(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return ({ oauthEnabled: Boolean(config.auth?.dingtalkOauth), devLogin: authDevLoginEnabled(ctx) });
}

async function handleGetAuthLogin(ctx: AppContext, _request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const auth = config.auth;
    const oauth = auth?.dingtalkOauth;
    if (oauth && auth?.sessionSecret) {
      const state = crypto.randomBytes(16).toString('hex');
      reply.header('set-cookie', serializeCookie(OAUTH_STATE_COOKIE, state, {
        maxAge: 600, httpOnly: true, sameSite: 'Lax', secure: auth.cookieSecure, path: '/auth',
      }));
      return reply.redirect(buildAuthorizeUrl(oauth, state));
    }
    if (authDevLoginEnabled(ctx)) return reply.redirect('/auth/dev-login?user=admin');
    return reply.code(503).type('text/plain').send('未配置登录方式：请设置 DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET / DINGTALK_REDIRECT_URI（或仅开发模式使用 AUTH_DEV_LOGIN=1）');
  }

async function handleGetAuthDevLogin(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const auth = config.auth;
    if (!auth?.sessionSecret || !authDevLoginEnabled(ctx)) return reply.code(404).type('text/plain').send('开发登录未启用');
    const q = request.query as { user?: string };
    const userId = (q.user ?? '').trim();
    if (!userId) return reply.code(400).type('text/plain').send('缺少 user 参数');
    const res = ensureUserForLogin(ctx, userId);
    if (!res.ok) return reply.code(res.status).type('text/plain').send(`登录失败：${res.error}`);
    setSession(ctx, reply, userId, config.clock.now());
    return reply.redirect('/');
  }

async function handleGetAuthCallback(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const auth = config.auth;
    const oauth = auth?.dingtalkOauth;
    if (!oauth || !auth?.sessionSecret) return reply.code(404).type('text/plain').send('未配置 OAuth 登录');
    const q = request.query as { code?: string; state?: string };
    const cookies = parseCookies(request.headers.cookie);
    if (!q.code || !q.state || cookies[OAUTH_STATE_COOKIE] !== q.state) {
      return reply.code(400).type('text/plain').send('登录状态校验失败，请重新登录');
    }
    try {
      const token = await exchangeCode(oauth, q.code);
      const info = await fetchUserInfo(oauth, token);
      const res = ensureUserForLogin(ctx, info.unionId);
      if (!res.ok) return reply.code(res.status).type('text/plain').send(`登录失败：${res.error}`);
      clearOAuthState(ctx, reply);
      setSession(ctx, reply, info.unionId, config.clock.now());
      return reply.redirect('/');
    } catch (e) {
      return reply.code(502).type('text/plain').send(`登录失败：${(e as Error).message}`);
    }
  }

async function handleGetAuthLogout(ctx: AppContext, _request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    reply.header('set-cookie', serializeCookie(SESSION_COOKIE, '', {
      maxAge: 0, httpOnly: true, sameSite: 'Lax', secure: Boolean(config.auth?.cookieSecure), path: '/',
    }));
    return reply.redirect('/');
  }

async function handleGetApiMe(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return ({ user_id: request.identity!.userId, role: request.identity!.role });
}

function authDevLoginEnabled(ctx: AppContext): boolean {
  return Boolean(ctx.config.auth?.devLogin);
}

function setSession(ctx: AppContext, reply: FastifyReply, userId: string, now: Date): void {
  const auth = ctx.config.auth!;
  reply.header('set-cookie', serializeCookie(SESSION_COOKIE, signSession(userId, auth.sessionSecret!, auth.ttlSeconds, now), {
    maxAge: auth.ttlSeconds, httpOnly: true, sameSite: 'Lax', secure: auth.cookieSecure, path: '/',
  }));
}

function clearOAuthState(ctx: AppContext, reply: FastifyReply): void {
  reply.header('set-cookie', serializeCookie(OAUTH_STATE_COOKIE, '', {
    maxAge: 0, httpOnly: true, sameSite: 'Lax', secure: Boolean(ctx.config.auth?.cookieSecure), path: '/auth',
  }));
}

function ensureUserForLogin(ctx: AppContext, userId: string): { ok: true; role: string } | { ok: false; status: number; error: string } {
  const { config, userService } = ctx;
  const existing = userService.get(userId).ok;
  if (!existing && !config.bootstrapUsers?.[userId]) {
    const reg = userService.register({ unionId: userId, userId, role: 'learner' });
    if (!reg.ok) return reg;
  }
  const eff = userService.effectiveRole(userId, 'learner');
  if (!eff.ok) return eff;
  return { ok: true, role: eff.role };
}
