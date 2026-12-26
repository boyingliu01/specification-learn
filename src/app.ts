import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { envConfig, type AppConfig } from './config.js';
import { openDb, type Db } from './storage/db.js';
import {
  QuestionRepository, AttemptRepository, MemoryRepository, RecheckRepository, CheckinRepository,
  AuditRepository, IdempotencyRepository, NonceRepository, UserDeletedRepository,
} from './storage/repositories.js';
import { QuestionService } from './services/question-service.js';
import { PracticeService } from './services/practice-service.js';
import { StatsService } from './services/stats-service.js';
import { RecheckService } from './services/recheck-service.js';
import { verifyGatewaySignature, type Identity, type Role } from './auth/auth.js';
import { checkIdempotency, completeIdempotency, hashBody } from './http/idempotency.js';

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
const AUTH_EXEMPT = new Set(['GET /api/health']);

export function buildApp(deps: AppDeps = {}): { app: FastifyInstance; db: Db } {
  const config: AppConfig = { ...envConfig(), ...deps.config };
  const db = deps.db ?? openDb(config.dbPath);
  const questions = new QuestionRepository(db);
  const attempts = new AttemptRepository(db);
  const memory = new MemoryRepository(db);
  const rechecks = new RecheckRepository(db);
  const checkins = new CheckinRepository(db);
  const audit = new AuditRepository(db);
  const idempotency = new IdempotencyRepository(db);
  const nonces = new NonceRepository(db);
  const deleted = new UserDeletedRepository(db);

  const questionService = new QuestionService(questions, audit, config.clock);
  const practiceService = new PracticeService({
    questions, attempts, memory, checkins, deleted, audit, clock: config.clock,
    maxAnswersPerQuestionPerDay: config.limits.maxAnswersPerQuestionPerDay,
  });
  const statsService = new StatsService(attempts, questions, memory, config.clock, config.limits.aggregateMinUsers);
  const recheckService = new RecheckService(rechecks, questions, audit, config.clock);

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
    if (PUBLIC_ROUTES.has(`${method} ${target.split('?')[0]}`)) return;
    if (!request.routeOptions?.url) {
      return reply.code(404).send({ error: '未找到路由' });
    }
    const now = config.clock.now();
    const sigHeader = request.headers['x-gateway-sig'];
    const sig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
    const uid = request.headers['x-user-id'];
    const role = request.headers['x-role'];
    const body = (request as any).rawBody ?? '';

    if (config.gatewaySecret) {
      const check = verifyGatewaySignature({
        header: sig,
        method,
        target,
        userId: Array.isArray(uid) ? uid[0] : uid,
        role: Array.isArray(role) ? role[0] : role,
        body,
        secret: config.gatewaySecret,
        previousSecret: process.env.GATEWAY_SECRET_PREV,
        now,
        claimNonce: (nonce, exp) => nonces.claim(nonce, exp),
      });
      if (!check.ok) {
        return reply.code(401).send({ error: '未认证', reason: check.reason });
      }
    }
    const userId = Array.isArray(uid) ? uid[0] : uid;
    const roleVal = Array.isArray(role) ? role[0] : role;
    if (!userId || (roleVal !== 'learner' && roleVal !== 'editor' && roleVal !== 'admin')) {
      return reply.code(401).send({ error: '缺少或非法的身份头' });
    }
    const parsedRole = roleVal as Role;
    if (config.gatewaySecret && !sig) {
      return reply.code(401).send({ error: '请求必须携带网关签名' });
    }
    request.identity = { userId, role: parsedRole };
  });

  const requireRole = (roles: Role[]) => async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.identity) return reply.code(401).send({ error: '未认证' });
    if (!roles.includes(request.identity.role)) return reply.code(403).send({ error: '权限不足' });
  };

  app.get('/api/health', async () => ({ ok: true }));

  // ---------- Questions (admin) ----------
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

  app.get('/api/questions', { preHandler: requireRole(['admin', 'editor']) }, async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const list = questionService.list({
      status: q.status, dimension: q.dimension, type: q.type,
      mustKnow: q.must_know === undefined ? undefined : q.must_know === 'true',
    });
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
    const result = questionService.update(id, request.body as Record<string, unknown>, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { question: result.value };
  });

  app.delete('/api/questions/:id', { preHandler: requireRole(['admin', 'editor']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = questionService.remove(id, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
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

  // ---------- Practice (learner) ----------
  app.get('/api/practice/today', { preHandler: requireRole(['learner', 'editor', 'admin']) }, async (request, reply) => {
    const q = request.query as { user_id?: string; limit?: string };
    const userId = q.user_id ?? request.identity!.userId;
    if (userId !== request.identity!.userId && request.identity!.role !== 'admin') {
      return reply.code(403).send({ error: '权限不足' });
    }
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
    if (!questionId) { idempotency.delete(identity.userId, 'POST /api/practice/attempts', String(request.headers['idempotency-key'])); return reply.code(400).send({ error: 'question_id 必填' }); }
    const question = questionService.get(questionId);
    if (!question || question.status !== 'published') {
      idempotency.delete(identity.userId, 'POST /api/practice/attempts', String(request.headers['idempotency-key']));
      return reply.code(404).send({ error: '题目不存在' });
    }
    const limit = 5;
    if (!practiceService.isInTodayQueue(targetUser, questionId, limit)) {
      idempotency.delete(identity.userId, 'POST /api/practice/attempts', String(request.headers['idempotency-key']));
      return reply.code(403).send({ error: '该题不在当前队列中' });
    }
    const result = practiceService.attempt({
      userId: targetUser,
      questionId,
      answer: (body.answer as string | string[] | undefined) ?? '',
      latencyMs: typeof body.latency_ms === 'number' ? body.latency_ms : 0,
      source: typeof body.source === 'string' ? body.source : 'micro',
      limit,
    });
    if (!result.ok) {
      idempotency.delete(identity.userId, 'POST /api/practice/attempts', String(request.headers['idempotency-key']));
      return reply.code(result.status).send({ error: result.error });
    }
    completeIdempotency(idempotency, request, identity.userId, 'POST /api/practice/attempts', result.value);
    return result.value;
  });

  // ---------- User data ----------
  const selfOrAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    const { user_id } = request.params as { user_id: string };
    if (!request.identity) { return reply.code(401).send({ error: '未认证' }); }
    if (request.identity.userId !== user_id && request.identity.role !== 'admin') {
      return reply.code(404).send({ error: '用户不存在' });
    }
    return undefined;
  };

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

  app.delete('/api/users/:user_id/data', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, async (request, reply) => {
    const { user_id } = request.params as { user_id: string };
    const now = config.clock.now().toISOString();
    const wasDeleted = deleted.isDeleted(user_id);
    attempts.deleteByUser(user_id);
    memory.deleteByUser(user_id);
    rechecks.deleteByUser(user_id);
    checkins.deleteByUser(user_id);
    db.prepare('DELETE FROM idempotency WHERE user_id = ?').run(user_id);
    if (!wasDeleted) {
      const alias = `deleted:${Buffer.from(user_id).toString('base64url').slice(0, 12)}`;
      deleted.mark(user_id, now, alias);
      audit.pseudonymizeUser(user_id, alias);
      audit.append(alias, 'user.data.delete', alias, { at: now }, now);
    }
    return reply.code(204).send();
  });

  // ---------- Stats (admin) ----------
  app.get('/api/stats/overview', { preHandler: requireRole(['admin']) }, async () => statsService.overview());
  app.get('/api/stats/dimensions', { preHandler: requireRole(['admin']) }, async () => ({ dimensions: statsService.dimensions() }));
  app.get('/api/stats/must-know', { preHandler: requireRole(['admin']) }, async () => statsService.mustKnow());
  app.get('/api/stats/hardest', { preHandler: requireRole(['admin']) }, async () => ({ hardest: statsService.hardest() }));

  app.get('/api/admin/audit', { preHandler: requireRole(['admin']) }, async (request) => {
    const q = request.query as { limit?: string };
    return { entries: audit.list(Math.min(500, Math.max(1, Number(q.limit ?? 100)))) };
  });

  // ---------- Recheck (admin) ----------
  app.post('/api/recheck', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const body = (request.body ?? {}) as { user_id?: string; question_ids?: string[]; scheduled_at?: string };
    const result = recheckService.create({
      userId: body.user_id ?? '', questionIds: body.question_ids ?? [], scheduledAt: body.scheduled_at,
    }, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return reply.code(201).send(result.value);
  });

  app.get('/api/recheck/:id', { preHandler: requireRole(['admin']) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = recheckService.get(Number(id));
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    return task;
  });

  app.setErrorHandler(async (error: FastifyError, _request, reply) => {
    const status = error.statusCode ?? 500;
    if (status === 413) return reply.code(413).send({ error: '请求体过大' });
    return reply.code(status >= 400 && status < 600 ? status : 500).send({ error: error.message });
  });

  return { app, db };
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
