import { byDimension, firstAttempts, hardest, mustKnow, overview, rate } from '../domain/stats.js';
import { businessDate } from '../config.js';
import type { AttemptRepository, MemoryRepository, QuestionRepository, UserDeletedRepository } from '../storage/repositories.js';

export interface UserProgress {
  userId: string;
  totalAttempts: number;
  correctRate: number;
  streakDays: number;
  masteredCount: number;
  dueCount: number;
  wrongQuestions: { id: string; dimension: string; prompt: string }[];
  memory: { questionId: string; ease: number; intervalDays: number; dueAt: string; streak: number; lastResult: boolean | null; passed: boolean }[];
}

export class StatsService {
  constructor(
    private readonly attempts: AttemptRepository,
    private readonly questions: QuestionRepository,
    private readonly memory: MemoryRepository,
    private readonly clock: { now(): Date },
    private readonly minUsers: number,
    private readonly timezone: string = 'Asia/Shanghai',
    private readonly deleted?: UserDeletedRepository,
  ) {}

  private visibleAttempts() {
    const all = this.attempts.all();
    if (!this.deleted) return all;
    return all.filter((a) => !this.deleted!.isDeleted(a.userId));
  }

  overview() {
    const now = this.clock.now();
    return overview(this.visibleAttempts().map((a) => ({ userId: a.userId, questionId: a.questionId, correct: a.correct, createdAt: a.createdAt })), now);
  }

  dimensions() {
    const qs = new Map(this.questions.list().map((q) => [q.id, { id: q.id, dimension: q.dimension, mustKnow: q.mustKnow }]));
    return byDimension(this.visibleAttempts(), qs, this.minUsers);
  }

  mustKnow() {
    const qs = this.questions.list({ status: 'published' }).map((q) => ({ id: q.id, dimension: q.dimension, mustKnow: q.mustKnow }));
    return mustKnow(this.visibleAttempts(), qs);
  }

  hardest() {
    const qs = new Map(this.questions.list().map((q) => [q.id, { id: q.id, dimension: q.dimension, mustKnow: q.mustKnow }]));
    return hardest(this.visibleAttempts(), qs, this.minUsers);
  }

  progress(userId: string): UserProgress {
    const rows = this.deleted?.isDeleted(userId) ? [] : this.attempts.byUser(userId);
    const now = this.clock.now();
    const dates = [...new Set(rows.map((r) => businessDate(new Date(r.createdAt), this.timezone)))];
    const memory = this.deleted?.isDeleted(userId) ? [] : this.memory.byUser(userId);
    const wrong = [...new Set(rows.filter((r) => !r.correct).map((r) => r.questionId))];
    const qs = new Map(this.questions.list().map((q) => [q.id, q]));
    const today = businessDate(now, this.timezone);
    return {
      userId,
      totalAttempts: rows.length,
      correctRate: rate(rows.filter((r) => r.correct).length, rows.length),
      streakDays: streak(dates, today),
      masteredCount: memory.filter((m) => m.passed).length,
      dueCount: memory.filter((m) => new Date(m.dueAt).getTime() <= now.getTime()).length,
      wrongQuestions: wrong.map((id) => qs.get(id)).filter(Boolean).map((q) => ({ id: q!.id, dimension: q!.dimension, prompt: q!.prompt })),
      memory: memory.map((m) => ({ questionId: m.questionId, ease: m.ease, intervalDays: m.intervalDays, dueAt: m.dueAt, streak: m.streak, lastResult: m.lastResult, passed: m.passed })),
    };
  }
}

function streak(dates: string[], todayUtc: string): number {
  const set = new Set(dates);
  let cursor = new Date(`${todayUtc}T00:00:00.000Z`);
  if (!set.has(todayUtc)) {
    cursor = new Date(cursor.getTime() - 86400000);
    if (!set.has(cursor.toISOString().slice(0, 10))) return 0;
  }
  let n = 0;
  while (set.has(cursor.toISOString().slice(0, 10))) {
    n += 1;
    cursor = new Date(cursor.getTime() - 86400000);
  }
  return n;
}

export function citeFirstAttempts(all: Parameters<typeof firstAttempts>[0]) {
  return firstAttempts(all);
}
