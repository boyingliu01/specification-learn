import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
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
  QuestionRevisionRepository, ReportSubscriptionRepository, ChatSessionRepository, ChatInboundEventRepository,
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
import { BackupService } from './services/backup-service.js';
import { ChatService } from './services/chat-service.js';
import { LogNotifier } from './notifier/log-notifier.js';
import { DingTalkNotifier } from './notifier/dingtalk.js';
import { DingTalkAppNotifier } from './notifier/dingtalk-app.js';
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

export function buildApp(deps: AppDeps = {}): { app: FastifyInstance; db: Db; notifier: Notifier; scheduler: Scheduler; chat: ChatService; config: AppConfig } {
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
  const chatSessions = new ChatSessionRepository(db);
  const chatInboundEvents = new ChatInboundEventRepository(db);
  const userService = new UserService({ users: userRepo, deleted, attempts, memory, examPasses, audit, config, db, unionHistory, hmacTombstone: (v: string) => hmacUser(config.tombstoneSalt, v) });
  const sessionService = new SessionService({ sessions: sessionRepo, config });
  const recheckGrading = new RecheckGradingService({ rechecks, questions, attempts, draws, examPasses, audit, grades: recheckGrades, config });
  const feynmanReviewer = config.llmEndpoint
    ? new LlmReviewer(config, new HeuristicReviewer())
    : new HeuristicReviewer();

  const dingTalkApp = config.dingtalk.robotCode && config.dingtalk.appKey && config.dingtalk.appSecret
    ? new DingTalkAppNotifier({
        appKey: config.dingtalk.appKey, appSecret: config.dingtalk.appSecret, robotCode: config.dingtalk.robotCode,
        fetchImpl: config.dingtalk.fetchImpl, timeoutMs: config.dingtalk.timeoutMs,
        publicBaseUrl: config.publicBaseUrl,
      })
    : null;
  const notifier: Notifier = dingTalkApp
    ? {
        channel: 'dingtalk',
        send: async (msg) => {
          try {
            let dingUserId = userRepo.getDingtalkUserId(msg.userId);
            if (!dingUserId) {
              dingUserId = await dingTalkApp.resolveUserId(msg.userId);
              if (dingUserId) userRepo.setDingtalkUserId(msg.userId, dingUserId);
            }
            if (!dingUserId) return { ok: false, error: 'DingTalk userid not found', failureClass: 'definitely_failed' };
            return await dingTalkApp.sendToUser(dingUserId, msg);
          } catch (e) {
            return { ok: false, error: (e as Error).message, failureClass: 'unknown' };
          }
        },
      }
    : config.dingtalk.webhook
      ? new DingTalkNotifier({ webhook: config.dingtalk.webhook, fetchImpl: config.dingtalk.fetchImpl, timeoutMs: config.dingtalk.timeoutMs, publicBaseUrl: config.publicBaseUrl })
      : new LogNotifier();

  const questionService = new QuestionService(questions, audit, config.clock);
  const practiceService = new PracticeService({
    questions, attempts, memory, checkins, deleted, audit, clock: config.clock,
    maxAnswersPerQuestionPerDay: config.limits.maxAnswersPerQuestionPerDay, timezone: config.timezone,
  });
  const statsService = new StatsService(attempts, questions, memory, config.clock, config.limits.aggregateMinUsers, config.timezone, deleted);
  const recheckService = new RecheckService(rechecks, questions, audit, config.clock);
  const notifications = new NotificationService({ notifier, log: notificationLog, preferences, audit, deleted, config });
  const chatService = new ChatService({
    config, questions, practice: practiceService, rechecks, recheckGrading, recheckGrades,
    sessions: chatSessions, events: chatInboundEvents, users: userRepo, userService, notifier, audit,
    resolveUnionId: createUnionResolver(dingTalkApp),
  });
  const feynmanService = new FeynmanService({ submissions: feynmanRepo, questions, checkins, audit, config });
  const reportService = new ReportService({ attempts, questions, memory, feynman: feynmanRepo, sessions: sessionRepo, deleted, audit, recheckDraws: { byLocalMonth: (m: string) => draws.byLocalMonth(m).map((d) => ({ userId: d.userId, status: d.status })) }, config });
  const maintenanceService = new MaintenanceService({ db, config });
  const revisionService = new RevisionService({ db, questions, revisions: revisionRepo, audit, clock: config.clock });
  const recommendService = new RecommendService({ questions, memory, attempts, deleted, clock: config.clock });
  const feedbackService = new FeedbackService({ feedback: feedbackRepo, questions, audit, config });
  const backupService = createBackupService(db, config);
  const scheduler = new Scheduler({
    config, notifications, practice: practiceService, runs: schedulerRuns, preferences, examPasses, draws,
    schedules, rechecks, questions, audit, memory, deleted, notificationLog, idempotency, nonces,
    subscriptions: subscriptionRepo, maintenance: maintenanceService, backup: backupService, chat: chatService,
  });

  const app = Fastify({ logger: false, bodyLimit: config.limits.importMaxBytes });
  app.decorateRequest('identity', null);
  const metrics = trackRequestMetrics(app);

  app.addHook('preParsing', async (request, _reply, payload) => {
    const chunks: Buffer[] = [];
    for await (const chunk of payload as AsyncIterable<Buffer>) chunks.push(Buffer.from(chunk));
    request.rawBody = Buffer.concat(chunks).toString('utf8');
    const { Readable } = await import('node:stream');
    return Readable.from([request.rawBody]);
  });

  app.addHook('preHandler', createPreHandler({ config, nonces, userService }));

  app.get('/api/health', async (_request, reply) => {
    const counts = (() => {
      try { return { users: userRepo.count(), questions: questions.list().length, attempts: attempts.all().length }; } catch { return null; }
    })();
    if (!counts) return reply.code(500).send({ ok: false, error: 'db' });
    return { ok: true, version: APP_VERSION, time: config.clock.now().toISOString() };
  });

  const ctx: AppContext = {
    config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler, metrics,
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

  return { app, db, notifier, scheduler, chat: chatService, config };
}

function createUnionResolver(app: DingTalkAppNotifier | null): (staffUserId: string) => Promise<string | undefined> {
  return (staffUserId) => (app ? app.resolveUnionId(staffUserId) : Promise.resolve(undefined));
}

function createBackupService(db: Db, config: AppConfig): BackupService | undefined {
  return config.backup.dir ? new BackupService({ db, config }) : undefined;
}

function trackRequestMetrics(app: FastifyInstance): { requests: number; errors: number } {
  const state = { requests: 0, errors: 0 };
  app.addHook('onResponse', async (_request, reply) => {
    state.requests += 1;
    if (reply.statusCode >= 500) state.errors += 1;
  });
  return state;
}

function isAuthFreePath(method: string, pathOnly: string): boolean {
  if (PUBLIC_ROUTES.has(`${method} ${pathOnly}`)) return true;
  if (pathOnly === '/auth' || pathOnly.startsWith('/auth/')) return true;
  return false;
}

function handleStaticPath(request: FastifyRequest, reply: FastifyReply, method: string, pathOnly: string): boolean {
  if (!(pathOnly === '/' || pathOnly.startsWith('/assets/'))) return false;
  if (method !== 'GET' && method !== 'HEAD') {
    reply.code(405).send({ error: 'method_not_allowed' });
    return true;
  }
  request.identity = { userId: 'anonymous', role: 'learner' };
  return true;
}

function applySessionIdentity(
  request: FastifyRequest,
  reply: FastifyReply,
  now: Date,
  config: AppConfig,
  userService: UserService,
): boolean {
  const sessionUid = sessionUserIdFromCookie(request.headers.cookie, config, now);
  if (!sessionUid) return false;
  const eff = userService.effectiveRole(sessionUid, 'admin');
  if (!eff.ok) {
    reply.code(eff.status).send({ error: eff.error });
    return true;
  }
  request.identity = { userId: sessionUid, role: eff.role as Role };
  return true;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function gatewayAuthFailed(
  request: FastifyRequest,
  reply: FastifyReply,
  method: string,
  target: string,
  now: Date,
  config: AppConfig,
  nonces: NonceRepository,
): boolean {
  if (!config.gatewaySecret) {
    reply.code(401).send({ error: '未配置网关签名密钥（GATEWAY_SECRET），无法认证' });
    return true;
  }
  const check = verifyGatewaySignature({
    header: headerValue(request.headers['x-gateway-sig']),
    method, target,
    userId: headerValue(request.headers['x-user-id']),
    role: headerValue(request.headers['x-role']),
    body: request.rawBody ?? '',
    secret: config.gatewaySecret, previousSecret: process.env.GATEWAY_SECRET_PREV, now,
    claimNonce: (nonce, exp) => nonces.claim(nonce, exp),
  });
  if (!check.ok) {
    reply.code(401).send({ error: '未认证', reason: check.reason });
    return true;
  }
  return false;
}

function gatewayIdentityHeadersInvalid(reply: FastifyReply, userId: string | undefined, roleVal: string | undefined): boolean {
  if (!userId || (roleVal !== 'learner' && roleVal !== 'editor' && roleVal !== 'admin')) {
    reply.code(401).send({ error: '缺少或非法的身份头' });
    return true;
  }
  return false;
}

function assignGatewayIdentity(
  request: FastifyRequest,
  reply: FastifyReply,
  method: string,
  target: string,
  userId: string,
  roleVal: string,
  userService: UserService,
): void {
  const pathName = target.split('?')[0] ?? '';
  const selfPrefix = `/api/users/${encodeURIComponent(userId)}/`;
  const isSelfDeleteData = method === 'DELETE' && pathName === `${selfPrefix}data`;
  const isSelfReadData = method === 'GET' && (pathName.startsWith(selfPrefix) || pathName === '/api/practice/today');
  const eff = userService.effectiveRole(userId, roleVal);
  if (eff.ok) {
    request.identity = { userId, role: eff.role as Role };
    return;
  }
  if (eff.error === 'account_deleted' && (isSelfDeleteData || isSelfReadData)) {
    request.identity = { userId, role: 'learner' };
    return;
  }
  reply.code(eff.status).send({ error: eff.error });
}

function metricsTokenAuthorized(request: FastifyRequest, config: AppConfig): boolean {
  if (!config.metricsToken) return false;
  const header = request.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice(7));
  const expected = Buffer.from(config.metricsToken);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function handleMetricsTokenAuth(
  request: FastifyRequest,
  method: string,
  pathOnly: string,
  config: AppConfig,
): boolean {
  if (method !== 'GET' || pathOnly !== '/api/metrics') return false;
  if (!metricsTokenAuthorized(request, config)) return false;
  request.identity = { userId: 'metrics', role: 'admin' };
  return true;
}

function createPreHandler(deps: { config: AppConfig; nonces: NonceRepository; userService: UserService }) {
  const { config, nonces, userService } = deps;
  return async function preHandler(request: FastifyRequest, reply: FastifyReply) {
    const target = canonicalTarget(request.raw.url ?? request.url);
    const method = request.method;
    const pathOnly = target.split('?')[0] ?? '';
    if (handleMetricsTokenAuth(request, method, pathOnly, config)) return;
    if (isAuthFreePath(method, pathOnly)) return;
    if (handleStaticPath(request, reply, method, pathOnly)) return;
    if (!request.routeOptions?.url) return reply.code(404).send({ error: '未找到路由' });
    const now = config.clock.now();
    if (applySessionIdentity(request, reply, now, config, userService)) return;
    if (gatewayAuthFailed(request, reply, method, target, now, config, nonces)) return;
    const userId = headerValue(request.headers['x-user-id']);
    const roleVal = headerValue(request.headers['x-role']);
    if (gatewayIdentityHeadersInvalid(reply, userId, roleVal)) return;
    assignGatewayIdentity(request, reply, method, target, userId!, roleVal!, userService);
  };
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
