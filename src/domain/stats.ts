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
