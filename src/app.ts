import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { envConfig, type AppConfig } from './config.js';
import { APP_VERSION } from './version.js';
import { parseCookies, verifySession, SESSION_COOKIE } from './auth/session.js';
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
import { PracticeService } from './services/practice-service.js';
import { StatsService } from './services/stats-service.js';
import { RecheckService } from './services/recheck-service.js';
import { NotificationService } from './services/notification-service.js';
import { FeynmanService } from './services/feynman-service.js';
import { ReportService } from './services/report-service.js';
import { MaintenanceService } from './services/maintenance-service.js';
import { RevisionService } from './services/revision-service.js';
import { RecommendService } from './services/recommend-service.js';
import { FeedbackService } from './services/feedback-service.js';
import { UserService } from './services/user-service.js';
import { SessionService } from './services/session-service.js';
import { RecheckGradingService } from './services/recheck-grading.js';
import { HeuristicReviewer, LlmReviewer } from './services/feynman-reviewer.js';
import { Scheduler } from './scheduler/scheduler.js';
import { LogNotifier } from './notifier/log-notifier.js';
import { DingTalkNotifier } from './notifier/dingtalk.js';
import type { Notifier } from './notifier/types.js';
import { verifyGatewaySignature, type Identity, type Role } from './auth/auth.js';
import { hmacUser } from './crypto.js';
import { registerStatic } from './http/static.js';
import type { AppContext } from './routes/context.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerQuestionsRoutes } from './routes/questions.js';
import { registerLearningRoutes } from './routes/learning.js';
import { registerUsersRoutes } from './routes/users.js';
import { registerAdminRoutes } from './routes/admin.js';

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

  app.get('/api/health', async (_request, reply) => {
    const counts = (() => {
      try { return { users: userRepo.count(), questions: questions.list().length, attempts: attempts.all().length }; } catch { return null; }
    })();
    if (!counts) return reply.code(500).send({ ok: false, error: 'db' });
    return { ok: true, version: APP_VERSION, time: config.clock.now().toISOString() };
  });

  const ctx: AppContext = {
    config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler,
  };
  registerAuthRoutes(app, ctx);
  registerQuestionsRoutes(app, ctx);
  registerLearningRoutes(app, ctx);
  registerUsersRoutes(app, ctx);
  registerAdminRoutes(app, ctx);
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
