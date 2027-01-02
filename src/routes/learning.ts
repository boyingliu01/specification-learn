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
import { withCtx, parseListWindow, type AppContext } from './context.js';

export function registerLearningRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  app.get('/api/practice/today', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handleGetApiPracticeToday));
  app.post('/api/practice/attempts', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handlePostApiPracticeAttempts));
  app.get('/api/practice/recommend', { preHandler: [requireRole(['learner', 'editor', 'admin'])] }, withCtx(ctx, handleGetApiPracticeRecommend));
  app.post('/api/practice/sessions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handlePostApiPracticeSessions));
  app.post('/api/practice/sessions/:id/end', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handlePostApiPracticeSessionsByidEnd));
  app.get('/api/practice/sessions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handleGetApiPracticeSessions));
  app.post('/api/recheck/:id/attempts', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handlePostApiRecheckByidAttempts));
  app.get('/api/recheck/:id/questions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handleGetApiRecheckByidQuestions));
  app.get('/api/recheck/:id/result', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handleGetApiRecheckByidResult));
  app.get('/api/feynman/submissions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handleGetApiFeynmanSubmissions));
  app.post('/api/recheck', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiRecheck));
  app.get('/api/recheck/mine', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handleGetApiRecheckMine));
  app.get('/api/recheck/:id', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiRecheckByid));
  app.post('/api/exams/passes', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiExamsPasses));
  app.delete('/api/exams/passes/:user_id', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleDeleteApiExamsPassesByuserId));
  app.post('/api/recheck/schedule', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiRecheckSchedule));
  app.get('/api/recheck/schedule', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiRecheckSchedule));
  app.post('/api/feynman/submissions', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handlePostApiFeynmanSubmissions));
  app.get('/api/feynman/review-queue', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiFeynmanReviewQueue));
  app.get('/api/feynman/submissions/:id', { preHandler: requireRole(['learner', 'editor', 'admin']) }, withCtx(ctx, handleGetApiFeynmanSubmissionsByid));
  app.post('/api/feynman/submissions/:id/assist', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiFeynmanSubmissionsByidAssist));
  app.get('/api/feynman/assist/jobs/:id', { preHandler: requireRole(['admin']) }, withCtx(ctx, handleGetApiFeynmanAssistJobsByid));
  app.post('/api/feynman/assist/jobs/process', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiFeynmanAssistJobsProcess));
  app.post('/api/feynman/submissions/:id/review', { preHandler: requireRole(['admin']) }, withCtx(ctx, handlePostApiFeynmanSubmissionsByidReview));
  app.get('/api/feynman/:user_id/stats', { preHandler: [requireRole(['learner', 'editor', 'admin']), selfOrAdmin] }, withCtx(ctx, handleGetApiFeynmanByuserIdStats));

}

async function handleGetApiPracticeToday(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { user_id?: string; limit?: string };
    const userId = q.user_id ?? request.identity!.userId;
    if (userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    const limit = Math.min(10, Math.max(1, Number(q.limit ?? 1)));
    return practiceService.today(userId, limit);
  }

async function handlePostApiPracticeAttempts(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, idempotency, questionService, practiceService, recommendService } = ctx;
  const identity = request.identity!;
  const body = (request.body ?? {}) as Record<string, unknown>;
  const targetUser = typeof body.user_id === 'string' ? body.user_id : identity.userId;
  if (!canActForUser(identity, targetUser)) return reply.code(403).send({ error: '权限不足' });
  const now = config.clock.now();
  const bodyHash = hashBody(request.body);
  const idem = checkIdempotency({ repo: idempotency, request, reply, userId: identity.userId, route: 'POST /api/practice/attempts', bodyHash, required: true, now });
  if (idem.hit) return reply;
  const input = practiceAttemptInput(body);
  const key = String(request.headers['idempotency-key']);
  if (!input.questionId) return attemptFail(idempotency, reply, identity.userId, key, 400, 'question_id 必填');
  const question = questionService.get(input.questionId);
  if (!question || question.status !== 'published') return attemptFail(idempotency, reply, identity.userId, key, 404, '题目不存在');
  const limit = config.limits.maxAnswersPerQuestionPerDay;
  if (!attemptInQueue(practiceService, targetUser, input.questionId, limit, body, recommendService)) {
    return attemptFail(idempotency, reply, identity.userId, key, 403, '该题不在当前队列中');
  }
  const result = practiceService.attempt({ userId: targetUser, ...input, limit });
  if (!result.ok) return attemptFail(idempotency, reply, identity.userId, key, result.status, result.error);
  completeIdempotency(idempotency, request, identity.userId, 'POST /api/practice/attempts', result.value);
  return result.value;
}

async function handleGetApiPracticeRecommend(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { user_id?: string };
    const identity = request.identity!;
    const target = q.user_id ?? identity.userId;
    if (target !== identity.userId && identity.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    return recommendService.recommend(target);
  }

async function handlePostApiPracticeSessions(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const body = (request.body ?? {}) as { question_id?: string; source?: string };
    const r = sessionService.start(request.identity!.userId, body.question_id ?? null, body.source ?? 'practice');
    return reply.code(201).send(r);
  }

async function handlePostApiPracticeSessionsByidEnd(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { id } = request.params as { id: string };
    const r = sessionService.end(request.identity!.userId, Number(id));
    if (!r.ok) return reply.code(r.status).send({ error: r.error });
    return r.value;
  }

async function handleGetApiPracticeSessions(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const q = request.query as { user_id?: string; limit?: string };
    const userId = q.user_id ?? request.identity!.userId;
    if (userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    const limit = Math.min(100, Math.max(1, Number(q.limit ?? 20)));
    return { sessions: sessionService.list(userId, limit) };
  }

async function handlePostApiRecheckByidAttempts(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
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
  }

async function handleGetApiRecheckByidQuestions(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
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
  }

async function handleGetApiRecheckByidResult(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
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
  }

async function handleGetApiFeynmanSubmissions(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { db, feynmanRepo } = ctx;
  const q = request.query as { user_id?: string; limit?: string; offset?: string };
  const userId = q.user_id ?? request.identity!.userId;
  if (userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
  const window = parseListWindow(q, 50, 100);
  if (!window) return reply.code(400).send({ error: 'limit/offset 非法' });
  const all = feynmanRepo.byUser(userId);
  const items = all.slice(window.offset, window.offset + window.limit).map((s) => feynmanSubmissionItem(db, s));
  return { items, total: all.length };
}

async function handlePostApiRecheck(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const body = (request.body ?? {}) as { user_id?: string; question_ids?: string[]; scheduled_at?: string };
    const result = recheckService.create({
      userId: body.user_id ?? '', questionIds: body.question_ids ?? [], scheduledAt: body.scheduled_at,
    }, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return reply.code(201).send(result.value);
  }

async function handleGetApiRecheckMine(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const tasks = rechecks.byUser(request.identity!.userId).map((t) => ({
      id: t.id, scheduled_at: t.scheduledAt, status: t.status, question_count: t.questionIds.length,
    }));
    return { tasks };
  }

async function handleGetApiRecheckByid(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { id } = request.params as { id: string };
    const task = recheckService.get(Number(id));
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    return task;
  }

async function handlePostApiExamsPasses(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const body = (request.body ?? {}) as { user_id?: string; passed_at?: string };
    if (!body.user_id) return reply.code(400).send({ error: 'user_id 必填' });
    const passedAt = body.passed_at ?? config.clock.now().toISOString();
    examPasses.mark(body.user_id, passedAt);
    audit.append(request.identity!.userId, 'exam.pass', body.user_id, { passedAt }, config.clock.now().toISOString());
    return reply.code(201).send({ user_id: body.user_id, passed_at: passedAt });
  }

async function handleDeleteApiExamsPassesByuserId(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    examPasses.revoke(user_id);
    audit.append(request.identity!.userId, 'exam.pass.revoke', user_id, {}, config.clock.now().toISOString());
    return { revoked: true };
  }

async function handlePostApiRecheckSchedule(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, schedules, audit } = ctx;
  const body = (request.body ?? {}) as { months?: number; ratio?: number; window_days?: number; user_ids?: string[]; run_at?: string };
  const now = config.clock.now();
  const months = Number.isFinite(body.months) ? Number(body.months) : config.recheck.defaultMonths;
  const ratio = Math.min(0.2, Math.max(0.1, Number.isFinite(body.ratio) ? Number(body.ratio) : config.recheck.defaultRatio));
  const windowDays = Number.isFinite(body.window_days) ? Number(body.window_days) : config.recheck.drawWindowDays;
  const runAt = body.run_at ? new Date(body.run_at).toISOString() : now.toISOString();
  const eligible = recheckEligibleUsers(ctx, body, now, months);
  const localMonth = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit' }).format(now);
  const picked = pickRecheckUsers(ctx, eligible, localMonth, ratio);
  const id = schedules.insert({ runAt, windowDays, ratio, pickedUsers: picked, createdAt: now.toISOString() });
  audit.append(request.identity!.userId, 'recheck.schedule', String(id), { months, ratio, eligible: eligible.length, picked: picked.length }, now.toISOString());
  return reply.code(201).send({ id, run_at: runAt, window_days: windowDays, ratio, eligible: eligible.length, picked });
}

async function handleGetApiRecheckSchedule(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx; return { schedules: schedules.list() }; }

async function handlePostApiFeynmanSubmissions(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const identity = request.identity!;
    const body = (request.body ?? {}) as { user_id?: string; question_id?: string; answer_text?: string };
    const targetUser = body.user_id ?? identity.userId;
    if (targetUser !== identity.userId && identity.role !== 'admin') return reply.code(403).send({ error: '权限不足' });
    if (deleted.isDeleted(targetUser)) return reply.code(404).send({ error: '用户不存在' });
    const result = feynmanService.submit({ userId: targetUser, questionId: body.question_id ?? '', answerText: body.answer_text ?? '' });
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return reply.code(201).send(result.value);
  }

async function handleGetApiFeynmanReviewQueue(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  return ({ queue: feynmanService.reviewQueue() });
}

async function handleGetApiFeynmanSubmissionsByid(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { id } = request.params as { id: string };
    const s = feynmanService.get(Number(id)) as { userId?: string; assist?: unknown } | undefined;
    if (!s) return reply.code(404).send({ error: '提交不存在' });
    if (s.userId !== request.identity!.userId && request.identity!.role !== 'admin') return reply.code(404).send({ error: '提交不存在' });
    const assistRow = db.prepare('SELECT assist_json FROM feynman_submission WHERE id = ?').get(Number(id)) as { assist_json?: string } | undefined;
    const assist = assistRow?.assist_json ? JSON.parse(assistRow.assist_json) : undefined;
    return { ...s, assist };
  }

async function handlePostApiFeynmanSubmissionsByidAssist(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { id } = request.params as { id: string };
    const q = request.query as { async?: string };
    const sub = feynmanService.get(Number(id));
    if (!sub) return reply.code(404).send({ error: '提交不存在' });
    if (q.async === '1' || q.async === 'true') {
      const jobId = assistJobs.insert(Number(id), config.clock.now().toISOString());
      return reply.code(202).send({ job_id: jobId, status: 'pending' });
    }
    const result = await runAssist(ctx, Number(id));
    if (!result.ok) return reply.code(404).send({ error: '提交不存在' });
    return { id: Number(id), assist: result.assist };
  }

async function handleGetApiFeynmanAssistJobsByid(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { id } = request.params as { id: string };
    const job = assistJobs.get(Number(id));
    if (!job) return reply.code(404).send({ error: '任务不存在' });
    return job;
  }

async function handlePostApiFeynmanAssistJobsProcess(ctx: AppContext) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    let processed = 0; let failed = 0;
    for (const job of assistJobs.pending().slice(0, 100)) {
      const r = await runAssist(ctx, job.submissionId);
      if (r.ok) { assistJobs.finish(job.id, 'done', config.clock.now().toISOString()); processed += 1; }
      else { assistJobs.finish(job.id, 'failed', config.clock.now().toISOString()); failed += 1; }
    }
    return { processed, failed };
  }

async function handlePostApiFeynmanSubmissionsByidReview(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { pass?: boolean; note?: string };
    if (typeof body.pass !== 'boolean') return reply.code(400).send({ error: 'pass 必填' });
    const result = feynmanService.review(Number(id), body.pass, body.note, request.identity!.userId);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return result.value;
  }

async function handleGetApiFeynmanByuserIdStats(ctx: AppContext, request: FastifyRequest) {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
    const { user_id } = request.params as { user_id: string };
    return feynmanService.stats(user_id);
  }

async function runAssist(ctx: AppContext, subId: number): Promise<{ ok: true; assist: unknown } | { ok: false }> {
  const { config, db, notifier, questions, attempts, memory, rechecks, checkins, audit, idempotency, nonces, deleted, notificationLog, preferences, feynmanRepo, examPasses, draws, schedules, schedulerRuns, feedbackRepo, userRepo, unionHistory, assistJobs, recheckGrades, revisionRepo, subscriptionRepo, sessionRepo, userService, sessionService, recheckGrading, feynmanReviewer, questionService, practiceService, statsService, recheckService, notifications, feynmanService, reportService, maintenanceService, revisionService, recommendService, feedbackService, scheduler } = ctx;
  const sub = feynmanService.get(subId) as { answerText?: string; questionId?: string } | undefined;
    if (!sub) return { ok: false };
    const q = questionService.get(sub.questionId ?? '');
    const rubric = (q?.rubric as string[] | null) ?? [];
    const result = await feynmanReviewer.check(sub.answerText ?? '', rubric);
    const clean = sanitizeAssist(result);
    db.prepare('UPDATE feynman_submission SET assist_json = ? WHERE id = ?').run(JSON.stringify(clean), subId);
    return { ok: true, assist: clean };
  }

function canActForUser(identity: { userId: string; role: string }, targetUser: string): boolean {
  return targetUser === identity.userId || identity.role === 'admin';
}

function attemptInQueue(
  practiceService: AppContext['practiceService'],
  targetUser: string,
  questionId: string,
  limit: number,
  body: Record<string, unknown>,
  recommendService: AppContext['recommendService'],
): boolean {
  if (practiceService.isInTodayQueue(targetUser, questionId, limit)) return true;
  if (body.source !== 'recommend') return false;
  return recommendService.recommend(targetUser).items.some((i) => i.id === questionId);
}

function attemptLatencyMs(value: unknown): number {
  if (!Number.isInteger(value)) return 0;
  const ms = value as number;
  if (ms < 0 || ms > 600000) return 0;
  return ms;
}

function practiceAttemptInput(body: Record<string, unknown>) {
  const questionId = typeof body.question_id === 'string' ? body.question_id : '';
  const source = typeof body.source === 'string' ? body.source : 'micro';
  const answer = (body.answer as string | string[] | undefined) ?? '';
  return { questionId, source, answer, latencyMs: attemptLatencyMs(body.latency_ms) };
}

function attemptFail(
  idempotency: AppContext['idempotency'],
  reply: FastifyReply,
  userId: string,
  key: string,
  status: number,
  error: string,
) {
  idempotency.delete(userId, 'POST /api/practice/attempts', key);
  return reply.code(status).send({ error });
}

function feynmanAssistFor(db: AppContext['db'], submissionId: number): unknown {
  const row = db.prepare('SELECT assist_json FROM feynman_submission WHERE id = ?').get(submissionId) as { assist_json?: string } | undefined;
  return row?.assist_json ? JSON.parse(row.assist_json) : null;
}

function feynmanSubmissionItem(
  db: AppContext['db'],
  s: { id: number; questionId: string; status: string; sampled: boolean; createdAt: string },
) {
  return {
    id: s.id,
    question_id: s.questionId,
    status: s.status,
    sampled: s.sampled,
    created_at: s.createdAt,
    assist: feynmanAssistFor(db, s.id),
  };
}

function recheckEligibleUsers(ctx: AppContext, body: { user_ids?: string[] }, now: Date, months: number): string[] {
  if (Array.isArray(body.user_ids)) {
    return body.user_ids.filter((u) => u && !ctx.deleted.isDeleted(u));
  }
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return ctx.examPasses.all()
    .filter((p) => new Date(p.passedAt).getTime() <= cutoff.getTime() && !ctx.deleted.isDeleted(p.userId))
    .map((p) => p.userId);
}

function pickRecheckUsers(ctx: AppContext, eligible: string[], localMonth: string, ratio: number): string[] {
  const picked: string[] = [];
  for (const userId of eligible) {
    if (ctx.draws.countForMonth(localMonth, userId) >= ctx.config.recheck.maxDrawsPerMonth) continue;
    if (ctx.draws.activeFor(localMonth, userId)) continue;
    if (ctx.config.random() <= ratio) picked.push(userId);
  }
  return picked;
}


