===== FILE: src/config.ts =====
export interface Clock {
  now(): Date;
}

export interface AppConfig {
  clock: Clock;
  dbPath: string;
  gatewaySecret?: string;
  retentionDays: number;
  limits: {
    maxAnswersPerQuestionPerDay: number;
    importMaxItems: number;
    importMaxBytes: number;
    aggregateMinUsers: number;
  };
}

export const DEFAULT_LIMITS: AppConfig['limits'] = {
  maxAnswersPerQuestionPerDay: 3,
  importMaxItems: 200,
  importMaxBytes: 1024 * 1024,
  aggregateMinUsers: 3,
};

export function envConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    clock: { now: () => new Date() },
    dbPath: process.env.DB_PATH ?? './learn.db',
    gatewaySecret: process.env.GATEWAY_SECRET,
    retentionDays: Number(process.env.RETENTION_DAYS ?? 365),
    limits: DEFAULT_LIMITS,
    ...overrides,
  };
}

/** Deterministic test clock. */
export function fixedClock(iso: string): Clock & { advanceDays(days: number): void; set(iso: string): void } {
  let current = new Date(iso);
  return {
    now: () => new Date(current),
    advanceDays(days: number) {
      current = new Date(current.getTime() + days * 86400000);
    },
    set(iso2: string) {
      current = new Date(iso2);
    },
  };
}
===== FILE: src/domain/question.ts =====
export const QUESTION_TYPES = ['single', 'multi', 'truefalse', 'scenario', 'ordering', 'feynman'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_STATUSES = ['draft', 'review', 'published', 'retired'] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export interface Question {
  id: string;
  type: QuestionType;
  dimension: string;
  difficulty: number;
  prompt: string;
  options: string[] | null;
  answer: string | string[];
  explanation: string;
  source: string;
  tags: string[];
  mustKnow: boolean;
  items: string[] | null;
  rubric: string[] | null;
  timeLimitSec: number | null;
  status: QuestionStatus;
  version: number;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Legal status transitions. */
export const STATUS_TRANSITIONS: Record<QuestionStatus, QuestionStatus[]> = {
  draft: ['review', 'published'],
  review: ['published', 'draft'],
  published: ['retired'],
  retired: [],
};

export function canTransition(from: QuestionStatus, to: QuestionStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

export const REQUIRED_FIELDS = ['id', 'type', 'dimension', 'difficulty', 'prompt', 'answer', 'explanation', 'source'] as const;
export const ALLOWED_IMPORT_FIELDS = new Set<string>([
  ...REQUIRED_FIELDS,
  'options',
  'tags',
  'must_know',
  'items',
  'rubric',
  'time_limit_sec',
]);

export interface ImportError {
  index: number;
  message: string;
}

export interface ImportResult {
  imported: number;
  errors: ImportError[];
}

export function validateQuestionInput(raw: unknown): { ok: true; value: Omit<Question, 'createdAt' | 'updatedAt'> } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: '题目必须是对象' };
  }
  const o = raw as Record<string, unknown>;
  for (const key of Object.keys(o)) {
    if (!ALLOWED_IMPORT_FIELDS.has(key)) return { ok: false, error: `未知字段: ${key}` };
  }
  for (const f of REQUIRED_FIELDS) {
    if (o[f] === undefined || o[f] === null || o[f] === '') return { ok: false, error: `缺少必填字段: ${f}` };
  }
  const type = o.type;
  if (typeof type !== 'string' || !QUESTION_TYPES.includes(type as QuestionType)) {
    return { ok: false, error: `非法题型: ${String(type)}` };
  }
  if (o.status !== undefined && o.status !== 'draft') {
    return { ok: false, error: '导入题目必须为 draft 状态（审核通过后才能发布）' };
  }
  const difficulty = Number(o.difficulty);
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 3) {
    return { ok: false, error: `difficulty 必须为 1-3 的整数: ${String(o.difficulty)}` };
  }
  if (typeof o.prompt !== 'string' || typeof o.explanation !== 'string' || typeof o.source !== 'string') {
    return { ok: false, error: 'prompt/explanation/source 必须为字符串' };
  }
  const tags = o.tags === undefined ? [] : o.tags;
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) return { ok: false, error: 'tags 必须为字符串数组' };
  const options = o.options === undefined ? null : o.options;
  if (options !== null && (!Array.isArray(options) || options.some((t) => typeof t !== 'string'))) {
    return { ok: false, error: 'options 必须为字符串数组' };
  }
  const mustKnow = o.must_know === true;
  const qtype = type as QuestionType;

  if (qtype === 'ordering') {
    const items = o.items;
    const ans = o.answer;
    if (!Array.isArray(items) || items.some((t) => typeof t !== 'string') || items.length < 2) {
      return { ok: false, error: 'ordering 题需要 items 字符串数组（至少 2 项）' };
    }
    if (!Array.isArray(ans) || ans.some((t) => typeof t !== 'string') || ans.length !== items.length) {
      return { ok: false, error: 'ordering 题 answer 必须为与 items 等长的字符串数组' };
    }
  }
  if (qtype === 'multi' && (typeof o.answer !== 'string' && !Array.isArray(o.answer))) {
    return { ok: false, error: 'multi 题 answer 必须为字符串或字符串数组' };
  }
  if (qtype === 'feynman' && o.rubric !== undefined && (!Array.isArray(o.rubric) || o.rubric.some((t) => typeof t !== 'string'))) {
    return { ok: false, error: 'rubric 必须为字符串数组' };
  }
  const answer = Array.isArray(o.answer) ? o.answer.map(String) : String(o.answer);
  return {
    ok: true,
    value: {
      id: String(o.id),
      type: qtype,
      dimension: String(o.dimension),
      difficulty,
      prompt: String(o.prompt),
      options: options as string[] | null,
      answer,
      explanation: String(o.explanation),
      source: String(o.source),
      tags: tags as string[],
      mustKnow,
      items: (o.items as string[] | undefined) ?? null,
      rubric: (o.rubric as string[] | undefined) ?? null,
      timeLimitSec: o.time_limit_sec === undefined ? null : Number(o.time_limit_sec),
      status: 'draft',
      version: 1,
      reviewedBy: null,
    },
  };
}

/** Normalize a submitted answer for comparison. */
export function normalizeAnswer(value: string | string[] | null | undefined): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  const s = String(value).trim();
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
    } catch {
      /* fall through */
    }
  }
  return s.split('|').map((v) => v.trim()).filter(Boolean);
}

export function grade(question: Question, submitted: string | string[]): boolean {
  if (question.type === 'feynman') return false;
  const expected = normalizeAnswer(question.answer);
  const actual = normalizeAnswer(submitted);
  if (expected.length !== actual.length) return false;
  if (question.type === 'ordering') {
    return expected.every((v, i) => v === actual[i]);
  }
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  if (expectedSet.size !== actualSet.size) return false;
  return [...expectedSet].every((v) => actualSet.has(v));
}
===== FILE: src/domain/sm2.ts =====
export interface MemoryState {
  userId: string;
  questionId: string;
  ease: number;
  intervalDays: number;
  dueAt: string;
  streak: number;
  lastResult: boolean | null;
  lastReviewedAt: string | null;
  passed: boolean;
}

export const INITIAL_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_EASE = 3.0;
export const STREAK_LADDER = [1, 3, 7, 14, 30, 90];
export const MAX_INTERVAL_DAYS = 365;
export const WRONG_RETRY_DAYS = 3;

export function initialMemory(userId: string, questionId: string, now: Date): MemoryState {
  return {
    userId,
    questionId,
    ease: INITIAL_EASE,
    intervalDays: 0,
    dueAt: now.toISOString(),
    streak: 0,
    lastResult: null,
    lastReviewedAt: null,
    passed: false,
  };
}

export interface Sm2Result {
  ease: number;
  intervalDays: number;
  dueAt: string;
  streak: number;
  passed: boolean;
}

/**
 * Apply SM-2 scheduling for one review.
 * - correct: streak+1; base interval from ladder ([1,3,7,14,30,90] for streak 1..6, then prev*1.5 capped 365);
 *   interval = round(base * ease / 2.5); ease = min(3.0, ease+0.1); passed = true
 * - wrong: streak=0, interval=3 days, ease = max(1.3, ease-0.2), passed = false (revoked if forgotten)
 */
export function applySm2(current: MemoryState, correct: boolean, now: Date): Sm2Result {
  if (correct) {
    const streak = current.streak + 1;
    const easeBase = Math.min(MAX_EASE, current.ease + 0.1);
    const ease = easeBase;
    let intervalDays: number;
    if (streak <= STREAK_LADDER.length) {
      intervalDays = STREAK_LADDER[streak - 1]!;
    } else {
      intervalDays = Math.max(1, Math.round(current.intervalDays * 1.5));
    }
    intervalDays = Math.min(MAX_INTERVAL_DAYS, intervalDays);
    return {
      ease,
      intervalDays,
      dueAt: addDays(now, intervalDays).toISOString(),
      streak,
      passed: true,
    };
  }
  const ease = Math.max(MIN_EASE, current.ease - 0.2);
  return {
    ease,
    intervalDays: WRONG_RETRY_DAYS,
    dueAt: addDays(now, WRONG_RETRY_DAYS).toISOString(),
    streak: 0,
    passed: false,
  };
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86400000);
}

export function isDue(state: MemoryState, now: Date): boolean {
  return new Date(state.dueAt).getTime() <= now.getTime();
}
===== FILE: src/domain/stats.ts =====
export interface AttemptRow {
  userId: string;
  questionId: string;
  correct: boolean;
  createdAt: string;
}

export interface QuestionMeta {
  id: string;
  dimension: string;
  mustKnow: boolean;
}

export interface OverviewStats {
  totalAttempts: number;
  correctRate: number;
  activeUsers7d: number;
  weeklyTouchRate: number;
  totalUsers: number;
}

export interface DimensionStats {
  dimension: string;
  attempts: number;
  correctRate: number;
  users: number;
}

export interface MustKnowStats {
  totalMustKnow: number;
  covered: number;
  coverageRate: number;
  passRate: number;
  passedPairs: number;
}

export interface HardestStat {
  questionId: string;
  dimension: string;
  attempts: number;
  wrongRate: number;
}

export function rate(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 10000) / 10000;
}

export function overview(attempts: AttemptRow[], now: Date): OverviewStats {
  const totalAttempts = attempts.length;
  const correct = attempts.filter((a) => a.correct).length;
  const since = now.getTime() - 7 * 86400000;
  const active = new Set(attempts.filter((a) => new Date(a.createdAt).getTime() >= since).map((a) => a.userId));
  const all = new Set(attempts.map((a) => a.userId));
  return {
    totalAttempts,
    correctRate: rate(correct, totalAttempts),
    activeUsers7d: active.size,
    weeklyTouchRate: rate(active.size, all.size),
    totalUsers: all.size,
  };
}

export function byDimension(attempts: AttemptRow[], questions: Map<string, QuestionMeta>, minUsers: number): DimensionStats[] {
  const buckets = new Map<string, { attempts: number; correct: number; users: Set<string> }>();
  for (const a of attempts) {
    const q = questions.get(a.questionId);
    if (!q) continue;
    const b = buckets.get(q.dimension) ?? { attempts: 0, correct: 0, users: new Set<string>() };
    b.attempts += 1;
    if (a.correct) b.correct += 1;
    b.users.add(a.userId);
    buckets.set(q.dimension, b);
  }
  return [...buckets.entries()]
    .filter(([, b]) => b.users.size >= minUsers)
    .map(([dimension, b]) => ({
      dimension,
      attempts: b.attempts,
      correctRate: rate(b.correct, b.attempts),
      users: b.users.size,
    }))
    .sort((x, y) => y.attempts - x.attempts);
}

/** First attempt per (user, question), used for must_know first-attempt accuracy. */
export function firstAttempts(attempts: AttemptRow[]): Map<string, AttemptRow> {
  const sorted = [...attempts].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const result = new Map<string, AttemptRow>();
  for (const a of sorted) {
    const key = `${a.userId}::${a.questionId}`;
    if (!result.has(key)) result.set(key, a);
  }
  return result;
}

export function mustKnow(attempts: AttemptRow[], questions: QuestionMeta[]): MustKnowStats {
  const mustKnowQ = questions.filter((q) => q.mustKnow);
  const ids = new Set(mustKnowQ.map((q) => q.id));
  const firsts = firstAttempts(attempts);
  const coveredIds = new Set<string>();
  let passedPairs = 0;
  let firstAttemptsOnMustKnow = 0;
  let firstCorrect = 0;
  for (const a of firsts.values()) {
    if (!ids.has(a.questionId)) continue;
    coveredIds.add(a.questionId);
    firstAttemptsOnMustKnow += 1;
    if (a.correct) firstCorrect += 1;
  }
  passedPairs = firstCorrect;
  return {
    totalMustKnow: mustKnowQ.length,
    covered: coveredIds.size,
    coverageRate: rate(coveredIds.size, mustKnowQ.length),
    passRate: rate(firstCorrect, firstAttemptsOnMustKnow),
    passedPairs,
  };
}

export function hardest(attempts: AttemptRow[], questions: Map<string, QuestionMeta>, minSample: number): HardestStat[] {
  const buckets = new Map<string, { attempts: number; wrong: number }>();
  for (const a of attempts) {
    if (!questions.has(a.questionId)) continue;
    const b = buckets.get(a.questionId) ?? { attempts: 0, wrong: 0 };
    b.attempts += 1;
    if (!a.correct) b.wrong += 1;
    buckets.set(a.questionId, b);
  }
  return [...buckets.entries()]
    .filter(([, b]) => b.attempts >= minSample)
    .map(([questionId, b]) => ({
      questionId,
      dimension: questions.get(questionId)!.dimension,
      attempts: b.attempts,
      wrongRate: rate(b.wrong, b.attempts),
    }))
    .sort((x, y) => y.wrongRate - x.wrongRate || y.attempts - x.attempts);
}

/** Consecutive days (UTC date strings YYYY-MM-DD) ending today or yesterday. */
export function streakDays(dates: string[], todayUtc: string): number {
  const set = new Set(dates);
  let streak = 0;
  let cursor = new Date(`${todayUtc}T00:00:00.000Z`);
  if (!set.has(todayUtc)) {
    cursor = new Date(cursor.getTime() - 86400000);
    if (!set.has(cursor.toISOString().slice(0, 10))) return 0;
  }
  while (set.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor = new Date(cursor.getTime() - 86400000);
  }
  return streak;
}
===== FILE: src/auth/auth.ts =====
import crypto from 'node:crypto';

export type Role = 'learner' | 'editor' | 'admin';
export interface Identity {
  userId: string;
  role: Role;
}

export const ROLES: Role[] = ['learner', 'editor', 'admin'];

export function timingSafeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** Build the canonical signature string (length-prefixed). */
export function signaturePayload(parts: {
  method: string;
  target: string;
  ts: string;
  nonce: string;
  userId: string;
  role: string;
  body: string;
}): string {
  const p = (label: string, value: string) => `${label}:${Buffer.byteLength(value, 'utf8')}:${value}`;
  return [
    p('method', parts.method),
    p('target', parts.target),
    p('ts', parts.ts),
    p('nonce', parts.nonce),
    p('uid', parts.userId),
    p('role', parts.role),
    p('body', parts.body),
  ].join('\n');
}

export function sign(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export interface SignatureCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Verify `x-gateway-sig: v1.<ts>.<nonce>.<hmac>` against the request.
 * - |now - ts| <= 60s
 * - HMAC-SHA256 matches (constant-time)
 * - nonce not replayed (repo claims it)
 */
export function verifyGatewaySignature(args: {
  header: string | undefined;
  method: string;
  target: string;
  userId: string | undefined;
  role: string | undefined;
  body: string;
  secret: string | undefined;
  previousSecret?: string;
  now: Date;
  claimNonce: (nonce: string, expiresAt: string) => boolean;
}): SignatureCheck {
  const { header, method, target, userId, role, body, secret, previousSecret, now, claimNonce } = args;
  if (!header) return { ok: false, reason: 'missing signature' };
  const parts = header.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return { ok: false, reason: 'bad signature format' };
  const [, ts, nonce, hmac] = parts;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(now.getTime() - tsNum) > 60_000) return { ok: false, reason: 'timestamp out of window' };
  if (!nonce || nonce.length > 128) return { ok: false, reason: 'bad nonce' };
  if (!secret) return { ok: false, reason: 'gateway secret not configured' };
  if (!userId || !role) return { ok: false, reason: 'missing identity' };
  const payload = signaturePayload({ method, target, ts: ts!, nonce: nonce!, userId, role, body });
  const expected = sign(payload, secret!);
  const previous = previousSecret ? sign(payload, previousSecret) : null;
  if (!timingSafeEqual(hmac!, expected) && !(previous && timingSafeEqual(hmac!, previous))) {
    return { ok: false, reason: 'signature mismatch' };
  }
  if (!claimNonce(nonce!, new Date(now.getTime() + 120_000).toISOString())) {
    return { ok: false, reason: 'nonce replay' };
  }
  return { ok: true };
}

/** Test helper: sign a request for the test gateway secret. */
export function createSignedHeaders(args: {
  secret: string;
  userId: string;
  role: Role;
  method: string;
  target: string;
  body: string;
  ts?: number;
  nonce?: string;
}) {
  const ts = String(args.ts ?? Date.now());
  const nonce = args.nonce ?? crypto.randomBytes(8).toString('hex');
  const payload = signaturePayload({
    method: args.method, target: args.target, ts, nonce, userId: args.userId, role: args.role, body: args.body,
  });
  const hmac = sign(payload, args.secret);
  return {
    'x-user-id': args.userId,
    'x-role': args.role,
    'x-gateway-sig': `v1.${ts}.${nonce}.${hmac}`,
  };
}
===== FILE: src/http/idempotency.ts =====
import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { IdempotencyRepository } from '../storage/repositories.js';

const KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const TTL_MS = 24 * 3600 * 1000;

export function hashBody(raw: unknown): string {
  const canonical = JSON.stringify(sortKeys(raw));
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]));
  }
  return value;
}

export interface IdempotencyOutcome {
  hit: boolean;
  replay?: string;
  error?: { status: number; message: string };
}

/**
 * Enforce idempotency for state-mutating requests.
 * Returns { hit:true, replay } when a stored response exists for the same (user, route, key, bodyHash).
 */
export function checkIdempotency(args: {
  repo: IdempotencyRepository;
  request: FastifyRequest;
  reply: FastifyReply;
  userId: string;
  route: string;
  bodyHash: string;
  required: boolean;
  now: Date;
}): IdempotencyOutcome {
  const { repo, request, reply, userId, route, bodyHash, required, now } = args;
  const key = request.headers['idempotency-key'];
  const keyStr = Array.isArray(key) ? key[0] : key;
  if (!keyStr) {
    if (required) {
      reply.code(400).send({ error: '缺少 Idempotency-Key 请求头' });
      return { hit: true, error: { status: 400, message: 'missing' } };
    }
    return { hit: false };
  }
  if (!KEY_PATTERN.test(keyStr)) {
    reply.code(400).send({ error: 'Idempotency-Key 格式非法' });
    return { hit: true, error: { status: 400, message: 'bad key' } };
  }
  const existing = repo.get(userId, route, keyStr);
  if (existing) {
    const age = now.getTime() - new Date(existing.createdAt).getTime();
    if (age <= TTL_MS) {
      if (existing.bodyHash !== bodyHash) {
        reply.code(409).send({ error: 'Idempotency-Key 已用于不同请求体' });
        return { hit: true, error: { status: 409, message: 'payload mismatch' } };
      }
      if (existing.inFlight || existing.responseJson === null) {
        reply.code(409).send({ error: '相同 Idempotency-Key 的请求正在处理中' });
        return { hit: true, error: { status: 409, message: 'in flight' } };
      }
      reply.code(200).send(JSON.parse(existing.responseJson));
      return { hit: true, replay: existing.responseJson };
    }
    repo.delete(userId, route, keyStr);
  }
  if (!repo.insertInFlight(userId, route, keyStr, bodyHash, now.toISOString())) {
    reply.code(409).send({ error: '相同 Idempotency-Key 的请求正在处理中' });
    return { hit: true, error: { status: 409, message: 'in flight' } };
  }
  return { hit: false };
}

export function completeIdempotency(repo: IdempotencyRepository, request: FastifyRequest, userId: string, route: string, response: unknown): void {
  const key = request.headers['idempotency-key'];
  const keyStr = Array.isArray(key) ? key[0] : key;
  if (!keyStr || !KEY_PATTERN.test(keyStr)) return;
  repo.complete(userId, route, keyStr, JSON.stringify(response));
}
===== FILE: src/app.ts =====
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
    const target = raw.url ?? request.url;
    const method = request.method;
    if (PUBLIC_ROUTES.has(`${method} ${target.split('?')[0]}`)) return;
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
    if (parsedRole === 'admin' && config.gatewaySecret && !sig) {
      return reply.code(401).send({ error: '管理员请求必须携带网关签名' });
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
