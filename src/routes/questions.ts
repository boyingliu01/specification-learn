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

export function registerQuestionsRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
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

}
