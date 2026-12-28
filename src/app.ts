import crypto from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { envConfig, businessDate, type AppConfig } from './config.js';
import { APP_VERSION } from './version.js';
import { parseCookies, serializeCookie, signSession, verifySession, SESSION_COOKIE, OAUTH_STATE_COOKIE } from './auth/session.js';
import { buildAuthorizeUrl, exchangeCode, fetchUserInfo } from './auth/oauth.js';
import { openDb, type Db } from './storage/db.js';
import {
  QuestionRepository, AttemptRepository, MemoryRepository, RecheckRepository, CheckinRepository,
  AuditRepository, IdempotencyRepository, NonceRepository, UserDeletedRepository,
  NotificationLogRepository, UserPreferenceRepository, FeynmanRepository, ExamPassRepository,
  ExamDrawRepository, RecheckScheduleRepository, SchedulerRunRepository, FeedbackRepository,
  UserRepository, LearningSessionRepository, UnionHistoryRepository, AssistJobRepository, RecheckGradeRepository,
  QuestionRevisionRepository, ReportSubscriptionRepository,
} from './storage/repositories.js';
import { QuestionService } from './services/question-service.js';
import { PracticeService, toLearnerQuestion } from './services/practice-service.js';
import { StatsService } from './services/stats-service.js';
import { RecheckService } from './services/recheck-service.js';
import { NotificationService } from './services/notification-service.js';
import { FeynmanService } from './services/feynman-service.js';
import { ReportService } from './services/report-service.js';
import { MaintenanceService } from './services/maintenance-service.js';
import { RevisionService } from './services/revision-service.js';
import { RecommendService } from './services/recommend-service.js';
import { FeedbackService } from './services/feedback-service.js';
import { seedQuestions, buildBulkSeed } from './seed.js';
import { UserService } from './services/user-service.js';
import { SessionService } from './services/session-service.js';
import { RecheckGradingService } from './services/recheck-grading.js';
import { HeuristicReviewer, LlmReviewer, sanitizeAssist } from './services/feynman-reviewer.js';
import { Scheduler, type RunResult } from './scheduler/scheduler.js';
import { LogNotifier } from './notifier/log-notifier.js';
import { DingTalkNotifier } from './notifier/dingtalk.js';
import type { Notifier } from './notifier/types.js';
import { verifyGatewaySignature, type Identity, type Role } from './auth/auth.js';
import { checkIdempotency, completeIdempotency, hashBody } from './http/idempotency.js';
import { hmacUser } from './crypto.js';
import { auditRange } from './http/link.js';
import { registerStatic } from './http/static.js';

export interface AppDeps {
  config?: Partial<AppConfig>;
  db?: Db;
}

declare module 'fastify' {
  interface FastifyRequest {
    identity: Identity | null;
    rawBody: string;
  }
}

const PUBLIC_ROUTES = new Set(['GET /api/health']);

export function buildApp(deps: AppDeps = {}): { app: FastifyInstance; db: Db; notifier: Notifier; scheduler: Scheduler } {
  const base = envConfig();
  const config: AppConfig = { ...base, ...deps.config };
  const db = deps.db ?? openDb(config.dbPath);
  const questions = new QuestionRepository(db);
  const attempts = new AttemptRepository(db);
  const memory = new MemoryRepository(db);
  const rechecks = new RecheckRepository(db);
  const checkins = new CheckinRepository(db);
  const audit = new AuditRepository(db);
  const idempotency = new IdempotencyRepository(db);
  const nonces = new NonceRepository(db);
  const deleted = new UserDeletedRepository(db, (uid) => hmacUser(config.tombstoneSalt, uid));
  const notificationLog = new NotificationLogRepository(db);
  const preferences = new UserPreferenceRepository(db);
  const feynmanRepo = new FeynmanRepository(db);
  const examPasses = new ExamPassRepository(db);
  const draws = new ExamDrawRepository(db);
  const schedules = new RecheckScheduleRepository(db);
  const schedulerRuns = new SchedulerRunRepository(db);
  const feedbackRepo = new FeedbackRepository(db);
  const userRepo = new UserRepository(db);
  const unionHistory = new UnionHistoryRepository(db);
  const assistJobs = new AssistJobRepository(db);
  const recheckGrades = new RecheckGradeRepository(db);
  const revisionRepo = new QuestionRevisionRepository(db);
  const subscriptionRepo = new ReportSubscriptionRepository(db);
  const sessionRepo = new LearningSessionRepository(db);
  const userService = new UserService({ users: userRepo, deleted, attempts, memory, examPasses, audit, config, db, unionHistory, hmacTombstone: (v: string) => hmacUser(config.tombstoneSalt, v) });
  const sessionService = new SessionService({ sessions: sessionRepo, config });
  const recheckGrading = new RecheckGradingService({ rechecks, questions, attempts, draws, examPasses, audit, grades: recheckGrades, config });
  const feynmanReviewer = config.llmEndpoint
    ? new LlmReviewer(config, new HeuristicReviewer())
    : new HeuristicReviewer();

  const notifier: Notifier = config.dingtalk.webhook
    ? new DingTalkNotifier({ webhook: config.dingtalk.webhook, fetchImpl: config.dingtalk.fetchImpl, timeoutMs: config.dingtalk.timeoutMs })
    : new LogNotifier();

  const questionService = new QuestionService(questions, audit, config.clock);
  const practiceService = new PracticeService({
    questions, attempts, memory, checkins, deleted, audit, clock: config.clock,
    maxAnswersPerQuestionPerDay: config.limits.maxAnswersPerQuestionPerDay, timezone: config.timezone,
  });
  const statsService = new StatsService(attempts, questions, memory, config.clock, config.limits.aggregateMinUsers, config.timezone, deleted);
  const recheckService = new RecheckService(rechecks, questions, audit, config.clock);
  const notifications = new NotificationService({ notifier, log: notificationLog, preferences, audit, deleted, config });
  const feynmanService = new FeynmanService({ submissions: feynmanRepo, questions, checkins, audit, config });
  const reportService = new ReportService({ attempts, questions, memory, feynman: feynmanRepo, sessions: sessionRepo, deleted, audit, recheckDraws: { byLocalMonth: (m: string) => draws.byLocalMonth(m).map((d) => ({ userId: d.userId, status: d.status })) }, config });
  const maintenanceService = new MaintenanceService({ db, config });
  const revisionService = new RevisionService({ db, questions, revisions: revisionRepo, audit, clock: config.clock });
  const recommendService = new RecommendService({ questions, memory, attempts, deleted, clock: config.clock });
  const feedbackService = new FeedbackService({ feedback: feedbackRepo, questions, audit, config });
  const scheduler = new Scheduler({
    config, notifications, practice: practiceService, runs: schedulerRuns, preferences, examPasses, draws,
    schedules, rechecks, questions, audit, memory, deleted, notificationLog, idempotency, nonces,
    subscriptions: subscriptionRepo, maintenance: maintenanceService,
  });

  const app = Fastify({ logger: false, bodyLimit: config.limits.importMaxBytes });
  app.decorateRequest('identity', null);

  app.addHook('preParsing', async (request, _reply, payload) => {
    const chunks: Buffer[] = [];
    for await (const chunk of payload as AsyncIterable<Buffer>) chunks.push(Buffer.from(chunk));
    request.rawBody = Buffer.concat(chunks).toString('utf8');
    const { Readable } = await import('node:stream');
    return Readable.from([request.rawBody]);
  });

  app.addHook('preHandler', async (request, reply) => {
    const raw = request.raw;
    const target = canonicalTarget(raw.url ?? request.url);
    const method = request.method;
    const pathOnly = target.split('?')[0] ?? '';
    if (PUBLIC_ROUTES.has(`${method} ${pathOnly}`)) return;
    if (pathOnly === '/auth' || pathOnly.startsWith('/auth/')) return;
    // v7 static hosting: GET / and GET /assets/* are public (the SPA shell and its assets);
    // non-GET on those paths is 405 before the gateway signature check (static surface only).
    if (pathOnly === '/' || pathOnly.startsWith('/assets/')) {
      if (method !== 'GET' && method !== 'HEAD') return reply.code(405).send({ error: 'method_not_allowed' });
      request.identity = { userId: 'anonymous', role: 'learner' };
      return;
    }
    if (!request.routeOptions?.url) return reply.code(404).send({ error: '未找到路由' });
    const now = config.clock.now();
    // Embedded browser auth: a valid session cookie identifies the user without gateway headers.
    const sessionUid = sessionUserIdFromCookie(request.headers.cookie, config, now);
    if (sessionUid) {
      const eff = userService.effectiveRole(sessionUid, 'admin');
      if (!eff.ok) return reply.code(eff.status).send({ error: eff.error });
      request.identity = { userId: sessionUid, role: eff.role as Role };
      return;
    }
    const sigHeader = request.headers['x-gateway-sig'];
    const sig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
    const uid = request.headers['x-user-id'];
    const role = request.headers['x-role'];
    const body = request.rawBody ?? '';
    // v7 fail-closed: without a gateway secret, every non-public route requires a signature
    // that cannot be produced — deny with 401 instead of trusting client-asserted headers.
    if (!config.gatewaySecret) {
      return reply.code(401).send({ error: '未配置网关签名密钥（GATEWAY_SECRET），无法认证' });
    }
    if (config.gatewaySecret) {
      const check = verifyGatewaySignature({
        header: sig, method, target,
        userId: Array.isArray(uid) ? uid[0] : uid, role: Array.isArray(role) ? role[0] : role,
        body, secret: config.gatewaySecret, previousSecret: process.env.GATEWAY_SECRET_PREV, now,
        claimNonce: (nonce, exp) => nonces.claim(nonce, exp),
      });
      if (!check.ok) return reply.code(401).send({ error: '未认证', reason: check.reason });
    }
    const userId = Array.isArray(uid) ? uid[0] : uid;
    const roleVal = Array.isArray(role) ? role[0] : role;
    if (!userId || (roleVal !== 'learner' && roleVal !== 'editor' && roleVal !== 'admin')) {
      return reply.code(401).send({ error: '缺少或非法的身份头' });
    }
    if (config.gatewaySecret && !sig) return reply.code(401).send({ error: '请求必须携带网关签名' });
    const pathName = target.split('?')[0] ?? '';
    const selfPrefix = `/api/users/${encodeURIComponent(userId)}/`;
    const isSelfDeleteData = method === 'DELETE' && pathName === `${selfPrefix}data`;
    const isSelfReadData = method === 'GET' && (pathName.startsWith(selfPrefix) || pathName === '/api/practice/today');
    const eff = userService.effectiveRole(userId, roleVal as string);
    if (!eff.ok) {
      if (eff.error === 'account_deleted' && (isSelfDeleteData || isSelfReadData)) {
        request.identity = { userId, role: 'learner' };
      } else {
        return reply.code(eff.status).send({ error: eff.error });
      }
    } else {
      request.identity = { userId, role: eff.role as Role };
    }
  });

  const requireRole = (roles: Role[]) => async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.identity) return reply.code(401).send({ error: '未认证' });
    if (!roles.includes(request.identity.role)) return reply.code(403).send({ error: '权限不足' });
  };
  const selfOrAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    const { user_id } = request.params as { user_id: string };
    if (!request.identity) return reply.code(401).send({ error: '未认证' });
    if (request.identity.userId !== user_id && request.identity.role !== 'admin') {
      return reply.code(404).send({ error: '用户不存在' });
    }
    return undefined;
  };

  app.get('/api/health', async (_request, reply) => {
    const counts = (() => {
      try { return { users: userRepo.count(), questions: questions.list().length, attempts: attempts.all().length }; } catch { return null; }
    })();
    if (!counts) return reply.code(500).send({ ok: false, error: 'db' });
    return { ok: true, version: APP_VERSION, time: config.clock.now().toISOString() };
  });

  // ---------- Auth (embedded browser login) + /api/me ----------
  const devLoginEnabled = Boolean(config.auth?.devLogin);
  const setSession = (reply: FastifyReply, userId: string, now: Date) => {
    const auth = config.auth!;
    reply.header('set-cookie', serializeCookie(SESSION_COOKIE, signSession(userId, auth.sessionSecret!, auth.ttlSeconds, now), {
      maxAge: auth.ttlSeconds, httpOnly: true, sameSite: 'Lax', secure: auth.cookieSecure, path: '/',
    }));
  };
  const clearOAuthState = (reply: FastifyReply) => {
    reply.header('set-cookie', serializeCookie(OAUTH_STATE_COOKIE, '', {
      maxAge: 0, httpOnly: true, sameSite: 'Lax', secure: Boolean(config.auth?.cookieSecure), path: '/auth',
    }));
  };
  const ensureUserForLogin = (userId: string): { ok: true; role: string } | { ok: false; status: number; error: string } => {
    const existing = userService.get(userId).ok;
    if (!existing && !config.bootstrapUsers?.[userId]) {
      const reg = userService.register({ unionId: userId, userId, role: 'learner' });
      if (!reg.ok) return reg;
    }
    const eff = userService.effectiveRole(userId, 'learner');
    if (!eff.ok) return eff;
    return { ok: true, role: eff.role };
  };

  app.get('/auth/config', async () => ({ oauthEnabled: Boolean(config.auth?.dingtalkOauth), devLogin: devLoginEnabled }));
  app.get('/auth/login', async (_request, reply) => {
    const auth = config.auth;
    const oauth = auth?.dingtalkOauth;
    if (oauth && auth?.sessionSecret) {
      const state = crypto.randomBytes(16).toString('hex');
      reply.header('set-cookie', serializeCookie(OAUTH_STATE_COOKIE, state, {
        maxAge: 600, httpOnly: true, sameSite: 'Lax', secure: auth.cookieSecure, path: '/auth',
      }));
      return reply.redirect(buildAuthorizeUrl(oauth, state));
    }
    if (devLoginEnabled) return reply.redirect('/auth/dev-login?user=admin');
    return reply.code(503).type('text/plain').send('未配置登录方式：请设置 DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET / DINGTALK_REDIRECT_URI（或仅开发模式使用 AUTH_DEV_LOGIN=1）');
  });
  app.get('/auth/dev-login', async (request, reply) => {
    const auth = config.auth;
    if (!auth?.sessionSecret || !devLoginEnabled) return reply.code(404).type('text/plain').send('开发登录未启用');
    const q = request.query as { user?: string };
    const userId = (q.user ?? '').trim();
    if (!userId) return reply.code(400).type('text/plain').send('缺少 user 参数');
    const res = ensureUserForLogin(userId);
    if (!res.ok) return reply.code(res.status).type('text/plain').send(`登录失败：${res.error}`);
    setSession(reply, userId, config.clock.now());
    return reply.redirect('/');
  });
  app.get('/auth/callback', async (request, reply) => {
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
      const res = ensureUserForLogin(info.unionId);
      if (!res.ok) return reply.code(res.status).type('text/plain').send(`登录失败：${res.error}`);
      clearOAuthState(reply);
      setSession(reply, info.unionId, config.clock.now());
      return reply.redirect('/');
    } catch (e) {
      return reply.code(502).type('text/plain').send(`登录失败：${(e as Error).message}`);
    }
  });
  app.get('/auth/logout', async (_request, reply) => {
    reply.header('set-cookie', serializeCookie(SESSION_COOKIE, '', {
      maxAge: 0, httpOnly: true, sameSite: 'Lax', secure: Boolean(config.auth?.cookieSecure), path: '/',
    }));
    return reply.redirect('/');
  });
  app.get('/api/me', async (request) => ({ user_id: request.identity!.userId, role: request.identity!.role }));

  // ---------- Questions ----------
  app.post('/api/questions', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const id = request.identity!;
    const bodyHash = hashBody(request.body);
    const now = config.clock.now();
    const idem = checkIdempotency({ repo: idempotency, request, reply, userId: id.userId, route: 'POST /api/questions', bodyHash, required: false, now });
    if (idem.hit) return reply;
    const result = questionService.create(request.body, id.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    const out = { question: result.value };
    completeIdempotency(idempotency, request, id.userId, 'POST /api/questions', out);
    return reply.code(201).send(out);
  });
  app.get('/api/questions', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    let list = questionService.list({
      status: q.status, dimension: q.dimension, type: q.type,
      mustKnow: q.must_know === undefined ? undefined : q.must_know === 'true',
      difficulty: q.difficulty === undefined ? undefined : Number(q.difficulty),
      tag: q.tag,
    });
    if (q.q) {
      const needle = q.q.toLowerCase();
      list = list.filter((item) => [item.prompt, item.explanation, item.source, ...(item.options ?? []), ...item.tags]
        .some((v) => typeof v === 'string' && v.toLowerCase().includes(needle)));
    }
    const total = list.length;
    const limit = q.limit === undefined ? 50 : Number(q.limit);
    const offset = q.offset === undefined ? 0 : Number(q.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
      return reply.code(400).send({ error: 'limit/offset 非法' });
    }
    list = list.slice(offset, offset + limit);
    return { questions: list, total };
  });
  app.get('/api/questions/pending', { preHandler: requireRole(['admin']) }, async (request) => {
    const q = request.query as { status?: string };
    const status = q.status === 'review' ? 'review' : q.status === 'draft' ? 'draft' : undefined;
    const list = status
      ? questionService.list({ status })
      : [...questionService.list({ status: 'draft' }), ...questionService.list({ status: 'review' })];
    return { questions: list, total: list.length };
  });
  app.get('/api/questions/:id', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = questionService.get(id);
    if (!q) return reply.code(404).send({ error: '题目不存在' });
    return { question: q };
  });
  app.patch('/api/questions/:id', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const patch = request.body as Record<string, unknown>;
    const result = questionService.update(id, patch, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    const contentKeys = ['type', 'dimension', 'difficulty', 'prompt', 'options', 'answer', 'explanation', 'source', 'tags', 'mustKnow', 'items', 'rubric', 'timeLimitSec'];
    if (contentKeys.some((k) => patch[k] !== undefined)) revisionService.recordSnapshot(result.value as never, request.identity!.userId);
    return { question: result.value };
  });
  app.delete('/api/questions/:id', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = questionService.get(id);
    if (!q) return reply.code(404).send({ error: '题目不存在' });
    if (revisionRepo.hasForQuestion(id)) return reply.code(409).send({ error: 'has_revisions' });
    const result = questionService.remove(id, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    feedbackRepo.deleteByQuestion(id);
    return reply.code(204).send();
  });
  app.post('/api/questions/import', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const body = request.body as unknown;
    const items = Array.isArray(body) ? body : (body as { questions?: unknown[] })?.questions;
    if (!Array.isArray(items)) return reply.code(400).send({ error: '请求体必须为题目数组或 {questions:[]}' });
    if (items.length > config.limits.importMaxItems) {
      return reply.code(400).send({ error: `单批最多导入 ${config.limits.importMaxItems} 题` });
    }
    const result = questionService.importMany(items, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error, errors: result.errors });
    return reply.code(201).send(result.value);
  });
  const transitionRoute = (target: 'review' | 'published' | 'retired') => async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (revisionRepo.hasForQuestion(id)) return reply.code(409).send({ error: 'use_publish_revision' });
    const result = questionService.update(id, { status: target }, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { question: result.value };
  };
  app.post('/api/questions/:id/review', { preHandler: requireRole(['admin']) }, transitionRoute('review'));
  app.post('/api/questions/:id/publish', { preHandler: requireRole(['admin']) }, transitionRoute('published'));
  app.post('/api/questions/:id/retire', { preHandler: requireRole(['admin']) }, transitionRoute('retired'));

  // ---------- Practice ----------
  app.get('/api/practice/today', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const q = request.query as { user_id?: string; limit?: string };
    const userId = q.user_id ?? request.identity!.userId;
    if (userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    const limit = Math.min(10, Math.max(1, Number(q.limit ?? 1)));
    return practiceService.today(userId, limit);
  });
  app.post('/api/practice/attempts', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const identity = request.identity!;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const targetUser = typeof body.user_id === 'string' ? body.user_id : identity.userId;
    if (targetUser !== identity.userId && identity.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    const bodyHash = hashBody(request.body);
    const now = config.clock.now();
    const idem = checkIdempotency({ repo: idempotency, request, reply, userId: identity.userId, route: 'POST /api/practice/attempts', bodyHash, required: true, now });
    if (idem.hit) return reply;
    const questionId = typeof body.question_id === 'string' ? body.question_id : '';
    const key = String(request.headers['idempotency-key']);
    if (!questionId) { idempotency.delete(identity.userId, 'POST /api/practice/attempts', key); return reply.code(400).send({ error: 'question_id 必填' }); }
    const question = questionService.get(questionId);
    if (!question || question.status !== 'published') {
      idempotency.delete(identity.userId, 'POST /api/practice/attempts', key);
      return reply.code(404).send({ error: '题目不存在' });
    }
    const limit = config.limits.maxAnswersPerQuestionPerDay;
    const fromRecommend = body.source === 'recommend' && recommendService.recommend(targetUser).items.some((i) => i.id === questionId);
    if (!practiceService.isInTodayQueue(targetUser, questionId, limit) && !fromRecommend) {
      idempotency.delete(identity.userId, 'POST /api/practice/attempts', key);
      return reply.code(403).send({ error: '该题不在当前队列中' });
    }
    const result = practiceService.attempt({
      userId: targetUser, questionId, answer: (body.answer as string | string[] | undefined) ?? '',
      latencyMs: Number.isInteger(body.latency_ms) && (body.latency_ms as number) >= 0 && (body.latency_ms as number) <= 600000 ? (body.latency_ms as number) : 0,
      source: typeof body.source === 'string' ? body.source : 'micro', limit,
    });
    if (!result.ok) {
      idempotency.delete(identity.userId, 'POST /api/practice/attempts', key);
      return reply.code(result.status).send({ error: result.error });
    }
    completeIdempotency(idempotency, request, identity.userId, 'POST /api/practice/attempts', result.value);
    return result.value;
  });

  // ---------- User data ----------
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
  app.get('/api/practice/recommend', { preHandler: [requireRole(['learner', 'editor', 'admin'])] }, async (request, reply) => {
    const q = request.query as { user_id?: string };
    const identity = request.identity!;
    const target = q.user_id ?? identity.userId;
    if (target !== identity.userId && identity.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    return recommendService.recommend(target);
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

  // ---------- Reports (v3) ----------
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

  // ---------- Users / identity (v5) ----------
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

  // ---------- Learning sessions (v5) ----------
  app.post('/api/practice/sessions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { question_id?: string; source?: string };
    const r = sessionService.start(request.identity!.userId, body.question_id ?? null, body.source ?? 'practice');
    return reply.code(201).send(r);
  });
  app.post('/api/practice/sessions/:id/end', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const r = sessionService.end(request.identity!.userId, Number(id));
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });
  app.get('/api/practice/sessions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const q = request.query as { user_id?: string; limit?: string };
    const userId = q.user_id ?? request.identity!.userId;
    if (userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    const limit = Math.min(100, Math.max(1, Number(q.limit ?? 20)));
    return { sessions: sessionService.list(userId, limit) };
  });

  // ---------- Recheck grading (v5) ----------
  app.post('/api/recheck/:id/attempts', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { answers?: { question_id: string; answer: string | string[] }[]; question_id?: string; answer?: string | string[] };
    const identity = request.identity!;
    const taskId = Number(id);
    // admin may submit for himself only (selfOrAdmin not applicable to recheck task owner)
    void identity.role;
    let answers = body.answers;
    if (!answers && body.question_id) answers = [{ question_id: body.question_id, answer: body.answer ?? '' }];
    if (!Array.isArray(answers)) return reply.code(400).send({ error: 'answers 必填' });
    const r = recheckGrading.gradeAttempt(taskId, identity.userId, answers);
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  });

  // ---------- Users stats / merge / oauth mock (v6) ----------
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

  // ---------- v8: recheck questions/result + learner question + question feedback list ----------
  app.get('/api/recheck/:id/questions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = rechecks.get(Number(id));
    const identity = request.identity!;
    if (!task) return reply.code(404).send({ error: '抽考任务不存在' });
    if (task.userId !== identity.userId && identity.role !== 'admin') return reply.code(404).send({ error: '抽考任务不存在' });
    const questionsOut: unknown[] = [];
    const missing: string[] = [];
    for (const qid of task.questionIds) {
      const q = questions.get(qid);
      if (!q || q.status !== 'published') { missing.push(qid); continue; }
      questionsOut.push(toLearnerQuestion(q));
    }
    return { task_id: task.id, user_id: task.userId, question_ids: task.questionIds, questions: questionsOut, missing };
  });
  app.get('/api/recheck/:id/result', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = rechecks.get(Number(id));
    const identity = request.identity!;
    if (!task) return reply.code(404).send({ error: '抽考任务不存在' });
    if (task.userId !== identity.userId && identity.role !== 'admin') return reply.code(404).send({ error: '抽考任务不存在' });
    const allRows = recheckGrades.byTask(task.id, task.userId);
    if (allRows.length === 0) return reply.code(409).send({ error: 'not_graded' });
    // only rows belonging to the task's question set count (task questions may change/retire)
    const taskQ = new Set(task.questionIds);
    const rows = allRows.filter((r) => taskQ.has(r.questionId));
    const now = config.clock.now();
    const localMonth = businessDate(now, config.timezone).slice(0, 7);
    const draw = draws.latestFor(localMonth, task.userId);
    const correct = rows.filter((r) => r.correct).length;
    const complete = rows.length === task.questionIds.length;
    return {
      task_id: task.id, total: task.questionIds.length, judgeable: rows.length, correct,
      passed: complete ? correct >= Math.ceil(task.questionIds.length * 0.6) : false,
      partial: !complete,
      draw_status: draw?.status ?? 'unknown',
      items: rows.map((r) => ({ question_id: r.questionId, correct: r.correct })),
    };
  });
  app.get('/api/questions/:id/learner', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = questions.get(id);
    if (!q || q.status !== 'published') return reply.code(404).send({ error: '题目不存在' });
    return { question: toLearnerQuestion(q) };
  });
  app.get('/api/questions/:id/feedback', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = questions.get(id);
    if (!q) return reply.code(404).send({ error: '题目不存在' });
    const rows = db.prepare('SELECT * FROM question_feedback WHERE question_id = ? ORDER BY id DESC LIMIT 200').all(id) as any[];
    return { question_id: id, feedback: rows.map((r) => ({ id: r.id, user_id: r.user_id, reason: r.reason, comment: r.comment, status: r.status, resolution: r.resolution, resolution_note: r.resolution_note, created_at: r.created_at })) };
  });

  // ---------- Feedback (v4) ----------
  app.post('/api/questions/:id/feedback', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string; comment?: string };
    const result = feedbackService.submit({ questionId: id, userId: request.identity!.userId, reason: body.reason ?? '', comment: body.comment });
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return reply.code(201).send(result.value);
  });
  app.get('/api/questions/feedback/queue', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const q = request.query as { status?: string; limit?: string; offset?: string };
    const limit = q.limit === undefined ? 500 : Number(q.limit);
    const offset = q.offset === undefined ? 0 : Number(q.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !Number.isInteger(offset) || offset < 0) {
      return reply.code(400).send({ error: 'limit 1-500 / offset >=0' });
    }
    const result = feedbackService.queue(q.status ?? 'open', true, limit, offset);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { queue: result.value, total: feedbackService.queueCount(q.status ?? 'open') };
  });
  app.post('/api/questions/:id/feedback/resolve', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { action?: string; note?: string };
    const result = feedbackService.resolve(id, body.action ?? '', body.note, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return result.value;
  });
  app.post('/api/questions/seed', { preHandler: requireRole(['admin']) }, async (request) => {
    const q = request.query as { bulk?: string };
    if (q.bulk === '1' || q.bulk === 'true') {
      const list = buildBulkSeed();
      const r = questionService.importMany(list, request.identity!.userId);
      if (!r.ok) return { imported: 0, skipped: list.length, total: list.length };
      return { imported: r.value.imported, skipped: list.length - r.value.imported, total: list.length, errors: r.value.errors.length };
    }
    return seedQuestions(questionService, request.identity!.userId);
  });

  // ---------- v9: maintenance / revisions / recheck stats / feynman list ----------
  app.post('/api/admin/maintenance/cleanup', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { retention_days?: number; audit_retention_days?: number; dry_run?: boolean };
    const out = maintenanceService.cleanup({ retention_days: body.retention_days, audit_retention_days: body.audit_retention_days, dry_run: body.dry_run, actor: request.identity!.userId });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return out.value;
  });
  app.get('/api/admin/maintenance/stats', { preHandler: requireRole(['admin']) }, async () => maintenanceService.stats());
  app.post('/api/questions/:id/revise', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { patch?: Record<string, unknown> };
    const out = revisionService.revise(id, body.patch ?? {}, request.identity!.userId);
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return reply.code(201).send(out.value);
  });
  app.get('/api/questions/:id/revisions', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!questions.get(id) && revisionRepo.byQuestion(id).length === 0) return reply.code(404).send({ error: '题目不存在' });
    return { revisions: revisionService.list(id) };
  });
  app.get('/api/questions/revisions', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const q = request.query as { root_id?: string };
    if (!q.root_id) return reply.code(400).send({ error: 'root_id 必填' });
    return { revisions: revisionService.revisionsByRoot(q.root_id) };
  });
  app.get('/api/questions/:id/lineage', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const out = revisionService.lineage(id);
    if (!out) return reply.code(404).send({ error: '题目不存在' });
    return out;
  });
  app.post('/api/questions/:id/publish-revision', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const out = revisionService.publishRevision(id, request.identity!.userId);
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return out.value;
  });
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
  app.get('/api/feynman/submissions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const q = request.query as { user_id?: string; limit?: string; offset?: string };
    const userId = q.user_id ?? request.identity!.userId;
    if (userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    const limit = q.limit === undefined ? 50 : Number(q.limit);
    const offset = q.offset === undefined ? 0 : Number(q.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) return reply.code(400).send({ error: 'limit/offset 非法' });
    const all = feynmanRepo.byUser(userId);
    const items = all.slice(offset, offset + limit).map((s) => ({
      id: s.id, question_id: s.questionId, status: s.status, sampled: s.sampled, created_at: s.createdAt,
      assist: (db.prepare('SELECT assist_json FROM feynman_submission WHERE id = ?').get(s.id) as { assist_json?: string } | undefined)?.assist_json ? JSON.parse((db.prepare('SELECT assist_json FROM feynman_submission WHERE id = ?').get(s.id) as { assist_json?: string }).assist_json!) : null,
    }));
    return { items, total: all.length };
  });

  // ---------- Stats ----------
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

  // ---------- Recheck (v1 manual) ----------
  app.post('/api/recheck', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { user_id?: string; question_ids?: string[]; scheduled_at?: string };
    const result = recheckService.create({
      userId: body.user_id ?? '', questionIds: body.question_ids ?? [], scheduledAt: body.scheduled_at,
    }, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return reply.code(201).send(result.value);
  });
  app.get('/api/recheck/mine', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request) => {
    const tasks = rechecks.byUser(request.identity!.userId).map((t) => ({
      id: t.id, scheduled_at: t.scheduledAt, status: t.status, question_count: t.questionIds.length,
    }));
    return { tasks };
  });
  app.get('/api/recheck/:id', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = recheckService.get(Number(id));
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    return task;
  });

  // ---------- Exam pass / recheck schedule (v2) ----------
  app.post('/api/exams/passes', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { user_id?: string; passed_at?: string };
    if (!body.user_id) return reply.code(400).send({ error: 'user_id 必填' });
    const passedAt = body.passed_at ?? config.clock.now().toISOString();
    examPasses.mark(body.user_id, passedAt);
    audit.append(request.identity!.userId, 'exam.pass', body.user_id, { passedAt }, config.clock.now().toISOString());
    return reply.code(201).send({ user_id: body.user_id, passed_at: passedAt });
  });
  app.delete('/api/exams/passes/:user_id', { preHandler: requireRole(['admin']) }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    examPasses.revoke(user_id);
    audit.append(request.identity!.userId, 'exam.pass.revoke', user_id, {}, config.clock.now().toISOString());
    return { revoked: true };
  });
  app.post('/api/recheck/schedule', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { months?: number; ratio?: number; window_days?: number; user_ids?: string[]; run_at?: string };
    const now = config.clock.now();
    const months = Number.isFinite(body.months) ? Number(body.months) : config.recheck.defaultMonths;
    const ratio = Math.min(0.2, Math.max(0.1, Number.isFinite(body.ratio) ? Number(body.ratio) : config.recheck.defaultRatio));
    const windowDays = Number.isFinite(body.window_days) ? Number(body.window_days) : config.recheck.drawWindowDays;
    const runAt = body.run_at ? new Date(body.run_at).toISOString() : now.toISOString();
    let eligible: string[];
    if (Array.isArray(body.user_ids)) {
      eligible = body.user_ids.filter((u) => u && !deleted.isDeleted(u));
    } else {
      const cutoff = new Date(now.getTime());
      cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
      eligible = examPasses.all()
        .filter((p) => new Date(p.passedAt).getTime() <= cutoff.getTime() && !deleted.isDeleted(p.userId))
        .map((p) => p.userId);
    }
    const localMonth = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit' }).format(now);
    const picked: string[] = [];
    for (const userId of eligible) {
      if (draws.countForMonth(localMonth, userId) >= config.recheck.maxDrawsPerMonth) continue;
      if (draws.activeFor(localMonth, userId)) { continue; }

      if (config.random() <= ratio) picked.push(userId);
    }
    const id = schedules.insert({ runAt, windowDays, ratio, pickedUsers: picked, createdAt: now.toISOString() });
    audit.append(request.identity!.userId, 'recheck.schedule', String(id), { months, ratio, eligible: eligible.length, picked: picked.length }, now.toISOString());
    return reply.code(201).send({ id, run_at: runAt, window_days: windowDays, ratio, eligible: eligible.length, picked });
  });
  app.get('/api/recheck/schedule', { preHandler: requireRole(['admin']) }, async function recheckSchedules() { return { schedules: schedules.list() }; });

  // ---------- Notifications ----------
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

  // ---------- Scheduler ----------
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

  // ---------- Feynman ----------
  app.post('/api/feynman/submissions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const identity = request.identity!;
    const body = (request.body ?? {}) as { user_id?: string; question_id?: string; answer_text?: string };
    const targetUser = body.user_id ?? identity.userId;
    if (targetUser !== identity.userId && identity.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    if (deleted.isDeleted(targetUser)) return reply.code(404).send({ error: '用户不存在' });
    const result = feynmanService.submit({ userId: targetUser, questionId: body.question_id ?? '', answerText: body.answer_text ?? '' });
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return reply.code(201).send(result.value);
  });
  app.get('/api/feynman/review-queue', { preHandler: requireRole(['admin']) }, async () => ({ queue: feynmanService.reviewQueue() }));
  app.get('/api/feynman/submissions/:id', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const s = feynmanService.get(Number(id)) as { userId?: string; assist?: unknown } | undefined;
    if (!s) return reply.code(404).send({ error: '提交不存在' });
    if (s.userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(404).send({ error: '提交不存在' });
    const assistRow = db.prepare('SELECT assist_json FROM feynman_submission WHERE id = ?').get(Number(id)) as { assist_json?: string } | undefined;
    const assist = assistRow?.assist_json ? JSON.parse(assistRow.assist_json) : undefined;
    return { ...s, assist };
  });
  const runAssist = async (subId: number): Promise<{ ok: true; assist: unknown } | { ok: false }> => {
    const sub = feynmanService.get(subId) as { answerText?: string; questionId?: string } | undefined;
    if (!sub) return { ok: false };
    const q = questionService.get(sub.questionId ?? '');
    const rubric = (q?.rubric as string[] | null) ?? [];
    const result = await feynmanReviewer.check(sub.answerText ?? '', rubric);
    const clean = sanitizeAssist(result);
    db.prepare('UPDATE feynman_submission SET assist_json = ? WHERE id = ?').run(JSON.stringify(clean), subId);
    return { ok: true, assist: clean };
  };
  app.post('/api/feynman/submissions/:id/assist', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = request.query as { async?: string };
    const sub = feynmanService.get(Number(id));
    if (!sub) return reply.code(404).send({ error: '提交不存在' });
    if (q.async === '1' || q.async === 'true') {
      const jobId = assistJobs.insert(Number(id), config.clock.now().toISOString());
      return reply.code(202).send({ job_id: jobId, status: 'pending' });
    }
    const result = await runAssist(Number(id));
    if (!result.ok) return reply.code(404).send({ error: '提交不存在' });
    return { id: Number(id), assist: result.assist };
  });
  app.get('/api/feynman/assist/jobs/:id', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const job = assistJobs.get(Number(id));
    if (!job) return reply.code(404).send({ error: '任务不存在' });
    return job;
  });
  app.post('/api/feynman/assist/jobs/process', { preHandler: requireRole(['admin']) }, async () => {
    let processed = 0; let failed = 0;
    for (const job of assistJobs.pending().slice(0, 100)) {
      const r = await runAssist(job.submissionId);
      if (r.ok) { assistJobs.finish(job.id, 'done', config.clock.now().toISOString()); processed += 1; }
      else { assistJobs.finish(job.id, 'failed', config.clock.now().toISOString()); failed += 1; }
    }
    return { processed, failed };
  });
  app.post('/api/feynman/submissions/:id/review', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { pass?: boolean; note?: string };
    if (typeof body.pass !== 'boolean') return reply.code(400).send({ error: 'pass 必填' });
    const result = feynmanService.review(Number(id), body.pass, body.note, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return result.value;
  });
  app.get('/api/feynman/:user_id/stats', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request) => {
    const { user_id } = request.params as { user_id: string };
    return feynmanService.stats(user_id);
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

  registerStatic(app, { staticDir: config.staticDir ?? './web/dist', root: process.cwd() });

  app.setErrorHandler(async (error: FastifyError, _request, reply) => {
    const status = error.statusCode ?? 500;
    if (status === 413) return reply.code(413).send({ error: '请求体过大' });
    return reply.code(status >= 400 && status < 600 ? status : 500).send({ error: error.message });
  });

  return { app, db, notifier, scheduler };
}

/** Canonicalize request target: path + sorted query params (stable for HMAC). */
export function canonicalTarget(url: string): string {
  const idx = url.indexOf('?');
  if (idx === -1) return url;
  const path = url.slice(0, idx);
  const params = new URLSearchParams(url.slice(idx + 1));
  const sorted = [...params.entries()].sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  const qs = new URLSearchParams(sorted).toString();
  return qs ? `${path}?${qs}` : path;
}


/** User id from a valid signed session cookie, or null. */
function sessionUserIdFromCookie(cookieHeader: string | undefined, config: AppConfig, now: Date): string | null {
  const auth = config.auth;
  if (!auth?.sessionSecret) return null;
  const raw = parseCookies(cookieHeader)[SESSION_COOKIE];
  if (!raw) return null;
  const session = verifySession(raw, auth.sessionSecret, now);
  return session ? session.userId : null;
}
