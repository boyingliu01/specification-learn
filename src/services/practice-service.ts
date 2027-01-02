import type { Question } from '../domain/question.js';
import { grade } from '../domain/question.js';
import type { MemoryState } from '../domain/sm2.js';
import { applySm2, initialMemory, isDue } from '../domain/sm2.js';
import type {
  AttemptRepository, MemoryRepository, QuestionRepository, CheckinRepository, AuditRepository,
  UserDeletedRepository,
} from '../storage/repositories.js';
import { businessDate } from '../config.js';

export interface PracticeDeps {
  questions: QuestionRepository;
  attempts: AttemptRepository;
  memory: MemoryRepository;
  checkins: CheckinRepository;
  deleted: UserDeletedRepository;
  audit: AuditRepository;
  clock: { now(): Date };
  maxAnswersPerQuestionPerDay: number;
  timezone: string;
}

/** Strip answer/explanation/rubric from learner-facing question payload. */
export function toLearnerQuestion(q: Question) {
  return {
    id: q.id, type: q.type, dimension: q.dimension, difficulty: q.difficulty,
    prompt: q.prompt, options: q.options, items: q.items, must_know: q.mustKnow, tags: q.tags,
    time_limit_sec: q.timeLimitSec, source: q.source, source_url: q.sourceUrl ?? null,
  };
}

export class PracticeService {
  constructor(private readonly deps: PracticeDeps) {}

  today(userId: string, limit: number): { questions: ReturnType<typeof toLearnerQuestion>[]; totalMustKnowDue: number } {
    const { questions, memory, clock, deleted } = this.deps;
    if (deleted.isDeleted(userId)) return { questions: [], totalMustKnowDue: 0 };
    const now = clock.now();
    const published = questions.list({ status: 'published' }).filter((q) => q.type !== 'feynman');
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

  attemptsInWindow(userId: string, fromIso: string, toIso: string): { correct: boolean }[] {
    return this.deps_attempts().byUser(userId).filter((a) => a.createdAt >= fromIso && a.createdAt < toIso);
  }

  private deps_attempts() { return this.deps.attempts; }

  quickProgress(userId: string): { streakDays: number; dueCount: number } {
    const { memory, checkins, clock } = this.deps;
    const now = clock.now();
    const today = businessDate(now, this.deps.timezone);
    const dates = checkins.datesByUser(userId).sort();
    let streakDays = 0;
    if (dates.length > 0) {
      const latest = dates[dates.length - 1]!;
      if (latest === today || latest === shiftDay(today, -1)) {
        streakDays = 1;
        let prev = latest;
        for (let i = dates.length - 2; i >= 0; i -= 1) {
          if (dates[i] === shiftDay(prev, -1)) { streakDays += 1; prev = dates[i]!; } else break;
        }
      }
    }
    const dueCount = memory.byUser(userId).filter((m) => new Date(m.dueAt).getTime() <= now.getTime()).length;
    return { streakDays, dueCount };
  }

  isInTodayQueue(userId: string, questionId: string, limit: number): boolean {
    const { questions, memory, attempts, clock } = this.deps;
    const q = questions.get(questionId);
    if (!q || q.status !== 'published') return false;
    const now = clock.now();
    const state = memory.get(userId, questionId);
    if (state && isDue(state, now)) return true;
    const { startIso, endIso } = businessDayRange(now, this.deps.timezone);
    if (attempts.countByUserQuestionBetween(userId, questionId, startIso, endIso) > 0) return true;
    const today = this.today(userId, limit);
    return today.questions.some((x) => x.id === questionId);
  }

  lastResult(userId: string, questionId: string): boolean | null {
    const s = this.deps.memory.get(userId, questionId);
    return s ? s.lastResult : null;
  }

  attempt(input: { userId: string; questionId: string; answer: string | string[]; latencyMs?: number; source?: string; limit: number }): { ok: false; status: number; error: string } | { ok: true; value: Record<string, unknown> } {
    const { questions, attempts, memory, checkins, clock, audit } = this.deps;
    if (this.deps.deleted.isDeleted(input.userId)) return { ok: false, status: 404, error: '用户不存在' };
    const q = questions.get(input.questionId);
    if (!q || q.status !== 'published') return { ok: false, status: 404, error: '题目不存在' };
    if (q.type === 'feynman') return { ok: false, status: 400, error: '费曼复述题请通过 /api/feynman/submissions 提交' };
    const now = clock.now();
    const day = businessDate(now, this.deps.timezone);
    const { startIso, endIso } = businessDayRange(now, this.deps.timezone);
    const count = attempts.countByUserQuestionBetween(input.userId, q.id, startIso, endIso);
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
      .filter((x) => x.id !== q.id && x.type !== 'feynman').slice(0, 3).map(toLearnerQuestion);
    return {
      ok: true,
      value: {
        correct,
        answer: q.answer,
        explanation: q.explanation,
        source: q.source,
        source_url: q.sourceUrl ?? null,
        memory: { ease: next.ease, interval_days: next.intervalDays, due_at: next.dueAt, streak: next.streak, passed: next.passed },
        similar,
      },
    };
  }
}



/** UTC range [start, end) covering the business day of `now` in `timezone`. */
export function businessDayRange(now: Date, timezone: string): { startIso: string; endIso: string } {
  const localDate = businessDate(now, timezone);
  const [y, m, d] = localDate.split('-').map(Number) as [number, number, number];
  // Find UTC instant for local midnight: iterate from UTC midnight using offset difference.
  const probe = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  const offsetMinutes = timezoneOffsetMinutes(probe, timezone);
  const start = new Date(probe.getTime() - offsetMinutes * 60000);
  const end = new Date(start.getTime() + 86400000);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

function timezoneOffsetMinutes(date: Date, timezone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const parts = Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) === 24 ? 0 : Number(parts.hour), Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - date.getTime()) / 60000);
}


function shiftDay(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
