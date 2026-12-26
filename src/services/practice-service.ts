import type { Question } from '../domain/question.js';
import { grade } from '../domain/question.js';
import type { MemoryState } from '../domain/sm2.js';
import { applySm2, initialMemory, isDue } from '../domain/sm2.js';
import type {
  AttemptRepository, MemoryRepository, QuestionRepository, CheckinRepository, AuditRepository,
  UserDeletedRepository,
} from '../storage/repositories.js';

export interface PracticeDeps {
  questions: QuestionRepository;
  attempts: AttemptRepository;
  memory: MemoryRepository;
  checkins: CheckinRepository;
  deleted: UserDeletedRepository;
  audit: AuditRepository;
  clock: { now(): Date };
  maxAnswersPerQuestionPerDay: number;
}

/** Strip answer/explanation/rubric from learner-facing question payload. */
export function toLearnerQuestion(q: Question) {
  return {
    id: q.id, type: q.type, dimension: q.dimension, difficulty: q.difficulty,
    prompt: q.prompt, options: q.options, items: q.items, must_know: q.mustKnow, tags: q.tags,
    time_limit_sec: q.timeLimitSec, source: q.source,
  };
}

export class PracticeService {
  constructor(private readonly deps: PracticeDeps) {}

  today(userId: string, limit: number): { questions: ReturnType<typeof toLearnerQuestion>[]; totalMustKnowDue: number } {
    const { questions, memory, clock } = this.deps;
    const now = clock.now();
    const published = questions.list({ status: 'published' });
    const byId = new Map(published.map((q) => [q.id, q]));
    const states = memory.byUser(userId);
    const dueMustKnow: Question[] = [];
    const dueNormal: Question[] = [];
    for (const s of states) {
      const q = byId.get(s.questionId);
      if (!q || !isDue(s, now)) continue;
      if (q.mustKnow) dueMustKnow.push(q); else dueNormal.push(q);
    }
    const seen = new Set(states.map((s) => s.questionId));
    const freshMustKnow = published.filter((q) => q.mustKnow && !seen.has(q.id));
    const freshNormal = published.filter((q) => !q.mustKnow && !seen.has(q.id));
    const picked: Question[] = [...dueMustKnow, ...freshMustKnow];
    const remainingAfterMustKnow = Math.max(0, limit - picked.length);
    picked.push(...dueNormal.slice(0, remainingAfterMustKnow));
    const remaining = Math.max(0, limit - picked.length);
    if (remaining > 0) picked.push(...freshNormal.slice(0, remaining));
    return { questions: picked.map(toLearnerQuestion), totalMustKnowDue: dueMustKnow.length };
  }

  isInTodayQueue(userId: string, questionId: string, limit: number): boolean {
    const { questions, memory, attempts, clock } = this.deps;
    const q = questions.get(questionId);
    if (!q || q.status !== 'published') return false;
    const now = clock.now();
    const state = memory.get(userId, questionId);
    if (state && isDue(state, now)) return true;
    const day = now.toISOString().slice(0, 10);
    if (attempts.countByUserQuestionDay(userId, questionId, day) > 0) return true;
    const today = this.today(userId, limit);
    return today.questions.some((x) => x.id === questionId);
  }

  lastResult(userId: string, questionId: string): boolean | null {
    const s = this.deps.memory.get(userId, questionId);
    return s ? s.lastResult : null;
  }

  attempt(input: { userId: string; questionId: string; answer: string | string[]; latencyMs?: number; source?: string; limit: number }): { ok: false; status: number; error: string } | { ok: true; value: Record<string, unknown> } {
    const { questions, attempts, memory, checkins, clock, audit } = this.deps;
    const q = questions.get(input.questionId);
    if (!q || q.status !== 'published') return { ok: false, status: 404, error: '题目不存在' };
    if (q.type === 'feynman') return { ok: false, status: 400, error: '费曼复述题不判分（Phase 2）' };
    const now = clock.now();
    const day = now.toISOString().slice(0, 10);
    const count = attempts.countByUserQuestionDay(input.userId, q.id, day);
    if (count >= this.deps.maxAnswersPerQuestionPerDay) {
      audit.append(input.userId, 'attempt.rate_limited', q.id, { count }, now.toISOString());
      return { ok: false, status: 429, error: '该题今日作答次数已达上限' };
    }
    const correct = grade(q, input.answer ?? '');
    const memoryState = memory.get(input.userId, q.id) ?? initialMemory(input.userId, q.id, now);
    const repeatToday = count > 0;
    attempts.insert({
      userId: input.userId, questionId: q.id, correct, answer: JSON.stringify(input.answer ?? ''),
      latencyMs: input.latencyMs ?? 0, source: input.source ?? 'micro', createdAt: now.toISOString(),
    });
    checkins.mark(input.userId, day);
    let next: MemoryState = memoryState;
    if (!repeatToday) {
      const r = applySm2(memoryState, correct, now);
      next = { ...memoryState, ...r, lastResult: correct, lastReviewedAt: now.toISOString() };
      memory.upsert(next);
    }
    const similar = questions.list({ status: 'published', dimension: q.dimension })
      .filter((x) => x.id !== q.id).slice(0, 3).map(toLearnerQuestion);
    return {
      ok: true,
      value: {
        correct,
        answer: q.answer,
        explanation: q.explanation,
        source: q.source,
        memory: { ease: next.ease, interval_days: next.intervalDays, due_at: next.dueAt, streak: next.streak, passed: next.passed },
        similar,
      },
    };
  }
}

