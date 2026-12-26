/** v3 report domain (pure functions, no IO). */

export interface AttemptLite {
  userId: string;
  questionId: string;
  correct: boolean;
  latencyMs?: number;
  createdAt: string;
}

export interface QuestionLite {
  id: string;
  dimension: string;
  mustKnow: boolean;
}

export interface MemoryLite {
  userId: string;
  questionId: string;
  passed: boolean;
  dueAt: string;
}

export function rate(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 10000) / 10000;
}

export const CURVE_LABELS = ['same-day', '1-7d', '8-30d', '31-90d', '>90d'] as const;

export function curveLabel(gapDays: number): string {
  if (gapDays < 1) return 'same-day';
  if (gapDays <= 7) return '1-7d';
  if (gapDays <= 30) return '8-30d';
  if (gapDays <= 90) return '31-90d';
  return '>90d';
}

export interface CurveBucket {
  label: string;
  attempts: number;
  correctRate: number;
  users: number;
}

export interface ForgettingCurveResult {
  buckets: CurveBucket[];
  firstAttemptRate: number;
  k: number;
}

/**
 * Bucket attempts by days since the previous attempt on the same question for the same user.
 * Attempts are processed in chronological order; the first attempt per (user, question) is excluded
 * from buckets and counted in firstAttemptRate. Buckets with < minUsers distinct users are omitted.
 */
export function forgettingCurve(attempts: AttemptLite[], minUsers: number, businessDateOf?: (iso: string) => string): ForgettingCurveResult {
  const sorted = [...attempts].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.questionId.localeCompare(b.questionId));
  const lastByPair = new Map<string, number>();
  const firsts = new Map<string, boolean>();
  const buckets = new Map<string, { attempts: number; correct: number; users: Set<string> }>();
  const dayOf = (iso: string) => (businessDateOf ? businessDateOf(iso) : iso.slice(0, 10));
  const dayOfPrev = new Map<string, string>();
  for (const a of sorted) {
    const key = `${a.userId}::${a.questionId}`;
    const t = new Date(a.createdAt).getTime();
    const prev = lastByPair.get(key);
    if (prev === undefined) {
      firsts.set(key, a.correct);
    } else {
      const curDay = dayOf(a.createdAt);
      const prevDay = dayOfPrev.get(key) ?? curDay;
      const gapDays = Math.round((new Date(`${curDay}T00:00:00.000Z`).getTime() - new Date(`${prevDay}T00:00:00.000Z`).getTime()) / 86400000);
      const label = curveLabel(gapDays);
      const b = buckets.get(label) ?? { attempts: 0, correct: 0, users: new Set<string>() };
      b.attempts += 1;
      if (a.correct) b.correct += 1;
      b.users.add(a.userId);
      buckets.set(label, b);
    }
    lastByPair.set(key, t);
    dayOfPrev.set(key, dayOf(a.createdAt));
  }
  const out: CurveBucket[] = [];
  for (const label of CURVE_LABELS) {
    const b = buckets.get(label);
    if (!b) continue;
    if (b.users.size < minUsers || b.attempts < minUsers) continue;
    out.push({ label, attempts: b.attempts, correctRate: rate(b.correct, b.attempts), users: b.users.size });
  }
  const firstCorrect = [...firsts.values()].filter(Boolean).length;
  return { buckets: out, firstAttemptRate: rate(firstCorrect, firsts.size), k: minUsers };
}

export interface WeakDimension {
  dimension: string;
  attempts: number;
  correctRate: number;
  wrongRate: number;
  users: number;
  topWrongQuestions: string[];
}

export interface WeakQuestion {
  questionId: string;
  dimension: string;
  attempts: number;
  wrongRate: number;
  users: number;
  mustKnow: boolean;
}

export interface ForgottenMustKnow {
  total: number;
  notPassed: number;
  uncovered: number;
}

export interface WeaknessesResult {
  dimensions: WeakDimension[];
  questions: WeakQuestion[];
  forgottenMustKnow: ForgottenMustKnow;
}

/**
 * Weakness report. Threshold uses distinct users (minUsers) AND attempts>=minUsers.
 * topWrongQuestions only includes questions that themselves have distinct users>=minUsers && attempts>=minUsers.
 */
export function weaknesses(
  attempts: AttemptLite[],
  questions: QuestionLite[],
  memories: MemoryLite[],
  minUsers: number,
  limit = 10,
): WeaknessesResult {
  const qById = new Map(questions.map((q) => [q.id, q]));
  // per question stats
  const qStats = new Map<string, { attempts: number; wrong: number; users: Set<string> }>();
  for (const a of attempts) {
    if (!qById.has(a.questionId)) continue;
    const b = qStats.get(a.questionId) ?? { attempts: 0, wrong: 0, users: new Set<string>() };
    b.attempts += 1;
    if (!a.correct) b.wrong += 1;
    b.users.add(a.userId);
    qStats.set(a.questionId, b);
  }
  const dimStats = new Map<string, { attempts: number; wrong: number; users: Set<string>; questionIds: Set<string> }>();
  for (const [qid, b] of qStats) {
    const q = qById.get(qid)!;
    const d = dimStats.get(q.dimension) ?? { attempts: 0, wrong: 0, users: new Set<string>(), questionIds: new Set<string>() };
    d.attempts += b.attempts;
    d.wrong += b.wrong;
    for (const u of b.users) d.users.add(u);
    d.questionIds.add(qid);
    dimStats.set(q.dimension, d);
  }
  const dimensions: WeakDimension[] = [...dimStats.entries()]
    .filter(([, d]) => d.users.size >= minUsers && d.attempts >= minUsers)
    .map(([dimension, d]) => {
      const topWrong = [...d.questionIds]
        .filter((qid) => {
          const s = qStats.get(qid)!;
          return s.users.size >= minUsers && s.attempts >= minUsers;
        })
        .sort((a, b) => {
          const sa = qStats.get(a)!;
          const sb = qStats.get(b)!;
          return sb.wrong / sb.attempts - sa.wrong / sa.attempts || sb.attempts - sa.attempts;
        })
        .slice(0, 5);
      return {
        dimension,
        attempts: d.attempts,
        correctRate: rate(d.attempts - d.wrong, d.attempts),
        wrongRate: rate(d.wrong, d.attempts),
        users: d.users.size,
        topWrongQuestions: topWrong,
      };
    })
    .sort((x, y) => y.wrongRate - x.wrongRate || y.attempts - x.attempts);

  const questionsOut: WeakQuestion[] = [...qStats.entries()]
    .filter(([, s]) => s.users.size >= minUsers && s.attempts >= minUsers)
    .map(([questionId, s]) => {
      const q = qById.get(questionId)!;
      return {
        questionId,
        dimension: q.dimension,
        attempts: s.attempts,
        wrongRate: rate(s.wrong, s.attempts),
        users: s.users.size,
        mustKnow: q.mustKnow,
      };
    })
    .sort((x, y) => y.wrongRate - x.wrongRate || y.attempts - x.attempts)
    .slice(0, limit);

  // forgotten must_know: published must_know questions × distinct users who have any record (attempt or memory)
  const mustKnowQ = questions.filter((q) => q.mustKnow);
  const mkIds = new Set(mustKnowQ.map((q) => q.id));
  const usersWithData = new Set<string>();
  const passedPairs = new Set<string>();
  const recordedPairs = new Set<string>();
  for (const a of attempts) {
    usersWithData.add(a.userId);
    if (mkIds.has(a.questionId)) recordedPairs.add(`${a.userId}::${a.questionId}`);
  }
  for (const m of memories) {
    usersWithData.add(m.userId);
    if (mkIds.has(m.questionId)) {
      recordedPairs.add(`${m.userId}::${m.questionId}`);
      if (m.passed) passedPairs.add(`${m.userId}::${m.questionId}`);
    }
  }
  const totalPairs = mustKnowQ.length * usersWithData.size;
  const notPassed = [...recordedPairs].filter((p) => !passedPairs.has(p)).length;
  const uncovered = Math.max(0, totalPairs - recordedPairs.size);
  return {
    dimensions,
    questions: questionsOut,
    forgottenMustKnow: { total: totalPairs, notPassed, uncovered },
  };
}

export interface PeriodStats {
  attempts: number;
  correctRate: number;
  activeUsers: number;
  activeDays: number;
}

export function periodStats(attempts: AttemptLite[], businessDateOf: (iso: string) => string, from: string, to: string): PeriodStats {
  const inRange = attempts.filter((a) => {
    const d = businessDateOf(a.createdAt);
    return d >= from && d <= to;
  });
  const correct = inRange.filter((a) => a.correct).length;
  const users = new Set(inRange.map((a) => a.userId));
  const days = new Set(inRange.map((a) => businessDateOf(a.createdAt)));
  return { attempts: inRange.length, correctRate: rate(correct, inRange.length), activeUsers: users.size, activeDays: days.size };
}

export interface WeeklyTouch {
  week: string;
  active: number;
  touchRate: number | null;
  suppressed?: boolean;
}

/** Weekly active users / touch rate (denominator = all distinct users in the window). */
export function weeklyTouch(
  attempts: AttemptLite[],
  businessDateOf: (iso: string) => string,
  businessWeekOf: (iso: string) => string,
  from: string,
  to: string,
  minUsers = 0,
): WeeklyTouch[] {
  const inRange = attempts.filter((a) => {
    const d = businessDateOf(a.createdAt);
    return d >= from && d <= to;
  });
  const totalUsers = new Set(inRange.map((a) => a.userId)).size;
  const weeks = new Map<string, Set<string>>();
  for (const a of inRange) {
    const w = businessWeekOf(a.createdAt);
    const s = weeks.get(w) ?? new Set<string>();
    s.add(a.userId);
    weeks.set(w, s);
  }
  return [...weeks.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([week, users]) => {
      if (minUsers > 0 && users.size < minUsers) return { week, active: users.size, touchRate: null, suppressed: true };
      return { week, active: users.size, touchRate: rate(users.size, totalUsers) };
    });
}

export interface AttemptsPerActive {
  attemptsPerActiveUser: number | null;
  suppressed: boolean;
}

/** attempts / distinct users; null + suppressed when distinct users < minUsers (privacy). */
export function attemptsPerActive(attempts: AttemptLite[], minUsers: number): AttemptsPerActive {
  const users = new Set(attempts.map((a) => a.userId)).size;
  if (users < minUsers) return { attemptsPerActiveUser: null, suppressed: true };
  return { attemptsPerActiveUser: Math.round((attempts.length / users) * 100) / 100, suppressed: false };
}

/** CSV cell escaping: quote + prevent spreadsheet formula injection. */
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export interface CsvSection {
  section: string;
  rows: { key1: string; key2: string; value: unknown }[];
}

export function toCsv(sections: CsvSection[]): string {
  const lines = ['section,key1,key2,value'];
  for (const s of sections) {
    for (const r of s.rows) {
      lines.push([s.section, r.key1, r.key2, r.value].map(csvCell).join(','));
    }
  }
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}
