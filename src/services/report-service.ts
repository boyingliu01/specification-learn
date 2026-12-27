import type { AppConfig } from '../config.js';
import { businessDate, businessWeek } from '../config.js';
import {
  attemptsPerActive, forgettingCurve, periodStats, toCsv, weaknesses, weeklyTouch,
  type AttemptLite,
} from '../domain/report.js';
import { rate } from '../domain/stats.js';
import type {
  AttemptRepository, FeynmanRepository, MemoryRepository, QuestionRepository,
  UserDeletedRepository, AuditRepository, LearningSessionRepository,
} from '../storage/repositories.js';

export interface ReportServiceDeps {
  attempts: AttemptRepository;
  questions: QuestionRepository;
  memory: MemoryRepository;
  feynman: FeynmanRepository;
  sessions?: LearningSessionRepository;
  deleted: UserDeletedRepository;
  audit: AuditRepository;
  recheckDraws?: { byLocalMonth(localMonth: string): { userId: string; status: string }[] };
  config: AppConfig;
}

const DAY_MS = 86400000;

function isoDayAdd(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function isDay(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00.000Z`).getTime());
}

function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00.000Z`).getTime() - new Date(`${from}T00:00:00.000Z`).getTime()) / DAY_MS);
}

function streakDays(dates: string[], toBusinessDay: string): number {
  const set = new Set(dates);
  let cursor = toBusinessDay;
  if (!set.has(cursor)) {
    cursor = isoDayAdd(cursor, -1);
    if (!set.has(cursor)) return 0;
  }
  let n = 0;
  while (set.has(cursor)) {
    n += 1;
    cursor = isoDayAdd(cursor, -1);
  }
  return n;
}

export class ReportService {
  constructor(private readonly deps: ReportServiceDeps) {}

  private dateOf(iso: string): string {
    return businessDate(new Date(iso), this.deps.config.timezone);
  }

  private weekOf(iso: string): string {
    return businessWeek(new Date(iso), this.deps.config.timezone);
  }

  /** Report dataset: attempts by non-deleted users on published questions (whitelist). */
  private attemptLite(): AttemptLite[] {
    const published = new Set(this.deps.questions.list({ status: 'published' }).map((q) => q.id));
    const all = this.deps.attempts.all();
    return all
      .filter((a) => published.has(a.questionId))
      .filter((a) => !this.deps.deleted.isDeleted(a.userId))
      .map((a) => ({ ...a }));
  }

  private questionLite() {
    return this.deps.questions.list().map((q) => ({ id: q.id, dimension: q.dimension, mustKnow: q.mustKnow }));
  }

  private memoryLite() {
    return this.deps.memory.all()
      .filter((m) => !this.deps.deleted.isDeleted(m.userId))
      .map((m) => ({ userId: m.userId, questionId: m.questionId, passed: m.passed, dueAt: m.dueAt }));
  }

  forgettingCurve(query: { from?: string; to?: string }) {
    const k = this.deps.config.limits.aggregateMinUsers;
    const { from, to, error } = this.resolveRange(query.from, query.to);
    if (error) return { ok: false as const, status: 400, error };
    let attempts = this.attemptLite();
    if (from && to) {
      attempts = attempts.filter((a) => {
        const d = this.dateOf(a.createdAt);
        return d >= from && d <= to;
      });
    }
    return { ok: true as const, value: forgettingCurve(attempts, k, (iso) => this.dateOf(iso)) };
  }

  weaknesses(query: { limit?: number }) {
    const k = this.deps.config.limits.aggregateMinUsers;
    const maxLimit = 50;
    const rawLimit = query.limit;
    const limit = Number.isInteger(rawLimit) && rawLimit! > 0 ? Math.min(maxLimit, Math.max(1, rawLimit!)) : 10;
    return { ...weaknesses(this.attemptLite(), this.questionLite(), this.memoryLite(), k, limit), k };
  }

  personalReport(userId: string, query: { from?: string; to?: string }) {
    const now = this.deps.config.clock.now();
    const today = businessDate(now, this.deps.config.timezone);
    const { from, to, error } = this.resolveRange(query.from, query.to, today);
    if (error) return { ok: false as const, status: 400, error };
    const rows = this.attemptLite().filter((a) => a.userId === userId);
    const inRange = rows.filter((a) => {
      const d = this.dateOf(a.createdAt);
      return d >= from! && d <= to!;
    });
    const dates = inRange.map((a) => this.dateOf(a.createdAt));
    const qs = new Map(this.deps.questions.list().map((q) => [q.id, q]));
    const dims = new Map<string, { attempts: number; correct: number }>();
    for (const a of inRange) {
      const q = qs.get(a.questionId);
      if (!q) continue;
      const d = dims.get(q.dimension) ?? { attempts: 0, correct: 0 };
      d.attempts += 1;
      if (a.correct) d.correct += 1;
      dims.set(q.dimension, d);
    }
    const dimensions = [...dims.entries()]
      .map(([dimension, d]) => ({ dimension, attempts: d.attempts, correctRate: rate(d.correct, d.attempts) }))
      .sort((x, y) => y.attempts - x.attempts);
    const perQ = new Map<string, { attempts: number; wrong: number }>();
    for (const a of inRange) {
      const b = perQ.get(a.questionId) ?? { attempts: 0, wrong: 0 };
      b.attempts += 1;
      if (!a.correct) b.wrong += 1;
      perQ.set(a.questionId, b);
    }
    const weakest = [...perQ.entries()]
      .map(([questionId, b]) => ({ questionId, attempts: b.attempts, wrongRate: rate(b.wrong, b.attempts) }))
      .sort((x, y) => y.wrongRate - x.wrongRate || y.attempts - x.attempts)
      .slice(0, 5);

    const allRows = rows;
    const memory = this.deps.memory.byUser(userId);
    const mustKnowQs = this.deps.questions.list({ status: 'published' }).filter((q) => q.mustKnow);
    const memoryByQ = new Map(memory.map((m) => [m.questionId, m]));
    const mustKnow = {
      total: mustKnowQs.length,
      passed: mustKnowQs.filter((q) => memoryByQ.get(q.id)?.passed).length,
      coverage: rate(mustKnowQs.filter((q) => memoryByQ.has(q.id)).length, mustKnowQs.length),
    };
    const sessionMs = this.sessionsMs((s) => s.userId === userId && this.dateOf(s.startedAt) >= from! && this.dateOf(s.startedAt) <= to!);
    const weeksCount = Math.max(1, Math.ceil((daysBetween(from!, to!) + 1) / 7));
    const learningMinutesPerWeek = Math.round((sessionMs / 60000 / weeksCount) * 100) / 100;
    const feynmanList = this.deps.feynman.byUser(userId);
    const feynman = {
      total: feynmanList.length,
      sampled: feynmanList.filter((f) => f.sampled).length,
      approved: feynmanList.filter((f) => f.status === 'approved').length,
    };
    const memoryState = {
      total: memory.length,
      due: memory.filter((m) => new Date(m.dueAt).getTime() <= now.getTime()).length,
      mastered: memory.filter((m) => m.passed).length,
    };
    const curve = forgettingCurve(rows, 1);
    return {
      ok: true as const,
      value: {
        user_id: userId,
        from,
        to,
        attempts: inRange.length,
        correctRate: rate(inRange.filter((a) => a.correct).length, inRange.length),
        activeDays: new Set(dates).size,
        streakDays: streakDays(dates, to!),
        dimensions,
        weakest,
        forgettingCurve: curve,
        mustKnow,
        memory: memoryState,
        feynman,
        attemptsPerActiveUser: inRange.length,
        learningMinutesPerWeek,
        totalAttempts: allRows.length,
      },
    };
  }

  orgReport(month?: string, format: string = 'json', actor = 'report') {
    const now = this.deps.config.clock.now();
    const tz = this.deps.config.timezone;
    const currentMonth = businessDate(now, tz).slice(0, 7);
    const m = month ?? currentMonth;
    if (!/^\d{4}-\d{2}$/.test(m)) return { ok: false as const, status: 400, error: 'month 格式应为 YYYY-MM' };
    const monthStart = `${m}-01`;
    const [y, mm] = m.split('-').map(Number) as [number, number];
    if (mm < 1 || mm > 12) return { ok: false as const, status: 400, error: 'month 非法' };
    const nextMonth = new Date(Date.UTC(y, mm, 1));
    const monthEnd = new Date(nextMonth.getTime() - DAY_MS).toISOString().slice(0, 10);
    if (format !== 'json' && format !== 'csv') return { ok: false as const, status: 400, error: 'format 仅支持 json/csv' };

    const all = this.attemptLite();
    const inRange = all.filter((a) => {
      const d = this.dateOf(a.createdAt);
      return d >= monthStart && d <= monthEnd;
    });
    const ps = periodStats(all, (iso) => this.dateOf(iso), monthStart, monthEnd);
    const totalUsers = new Set(inRange.map((a) => a.userId)).size;
    const kForWeek = this.deps.config.limits.aggregateMinUsers;
    const weekly = weeklyTouch(all, (iso) => this.dateOf(iso), (iso) => this.weekOf(iso), monthStart, monthEnd, kForWeek);
    const w = weaknesses(inRange, this.questionLite(), this.memoryLite(), this.deps.config.limits.aggregateMinUsers, 10);
    const curve = forgettingCurve(inRange, this.deps.config.limits.aggregateMinUsers);
    const apa = attemptsPerActive(inRange, this.deps.config.limits.aggregateMinUsers);
    const lms = this.learningMinutesPerWeek(monthStart, monthEnd, inRange);
    const mk = (() => {
      const publishedMk = this.deps.questions.list({ status: 'published' }).filter((q) => q.mustKnow);
      const ids = new Set(publishedMk.map((q) => q.id));
      const firsts = new Map<string, boolean>();
      for (const a of [...all].sort((x, y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime())) {
        const key = `${a.userId}::${a.questionId}`;
        if (ids.has(a.questionId) && !firsts.has(key)) firsts.set(key, a.correct);
      }
      const coveredUsers = new Set([...firsts.keys()].map((k) => k.split('::')[0])).size;
      const covered = new Set([...firsts.keys()].map((k) => k.split('::')[1])).size;
      const firstCorrect = [...firsts.values()].filter(Boolean).length;
      const k = this.deps.config.limits.aggregateMinUsers;
      const suppressCoverage = coveredUsers < k;
      const suppressPass = firsts.size < k;
      return {
        total: publishedMk.length, covered,
        coverageRate: suppressCoverage ? null : rate(covered, publishedMk.length),
        passRate: suppressPass ? null : rate(firstCorrect, firsts.size),
        suppressed: suppressCoverage || suppressPass,
      };
    })();
    const hardestStats = (() => {
      const qs = new Map(this.deps.questions.list().map((q) => [q.id, { id: q.id, dimension: q.dimension, mustKnow: q.mustKnow }]));
      const buckets = new Map<string, { attempts: number; wrong: number; users: Set<string> }>();
      for (const a of inRange) {
        if (!qs.has(a.questionId)) continue;
        const b = buckets.get(a.questionId) ?? { attempts: 0, wrong: 0, users: new Set<string>() };
        b.attempts += 1; if (!a.correct) b.wrong += 1; b.users.add(a.userId);
        buckets.set(a.questionId, b);
      }
      const k = this.deps.config.limits.aggregateMinUsers;
      return [...buckets.entries()]
        .filter(([, b]) => b.attempts >= k && b.users.size >= k)
        .map(([questionId, b]) => ({ questionId, dimension: qs.get(questionId)!.dimension, attempts: b.attempts, wrongRate: rate(b.wrong, b.attempts), users: b.users.size }))
        .sort((x, y) => y.wrongRate - x.wrongRate || y.attempts - x.attempts)
        .slice(0, 10);
    })();
    const feynmanAll = this.collectFeynman();
    const feynman = { submissions: feynmanAll.submissions, approved: feynmanAll.approved };
    const recheckRows = this.deps.recheckDraws?.byLocalMonth(m) ?? [];
    const recheckUsers = new Set(recheckRows.map((r) => r.userId)).size;
    const recheck = recheckUsers < this.deps.config.limits.aggregateMinUsers && recheckRows.length > 0
      ? { suppressed: true }
      : {
          draws: recheckRows.length,
          completed: recheckRows.filter((r) => r.status === 'completed').length,
          failed: recheckRows.filter((r) => r.status === 'failed').length,
        };

    const report = {
      month: m,
      from: monthStart,
      to: monthEnd,
      attempts: ps.attempts,
      correctRate: ps.correctRate,
      activeUsers: totalUsers,
      totalUsers: totalUsers,
      weekly,
      dimensions: w.dimensions,
      mustKnow: mk,
      hardest: hardestStats,
      forgettingCurve: curve,
      feynman,
      recheck,
      attemptsPerActiveUser: apa.attemptsPerActiveUser,
      suppressed: apa.suppressed,
      learningMinutesPerWeek: lms,
    };
    if (format === 'json') return { ok: true as const, value: report };
    // CSV
    const sections = [
      { section: 'overview', rows: [
        { key1: 'month', key2: '', value: report.month },
        { key1: 'attempts', key2: '', value: report.attempts },
        { key1: 'correctRate', key2: '', value: report.correctRate },
        { key1: 'activeUsers', key2: '', value: report.activeUsers },
        { key1: 'totalUsers', key2: '', value: report.totalUsers },
        { key1: 'attemptsPerActiveUser', key2: '', value: report.attemptsPerActiveUser ?? '' },
        { key1: 'suppressed', key2: '', value: report.suppressed },
      ] },
      { section: 'weekly', rows: weekly.flatMap((x) => [
        { key1: x.week, key2: 'active', value: x.active },
        { key1: x.week, key2: 'touchRate', value: x.touchRate === null ? '' : x.touchRate },
        { key1: x.week, key2: 'suppressed', value: x.suppressed ? 'true' : 'false' },
      ]) },
      { section: 'dimension', rows: report.dimensions.flatMap((d) => [
        { key1: d.dimension, key2: 'attempts', value: d.attempts },
        { key1: d.dimension, key2: 'correctRate', value: d.correctRate },
        { key1: d.dimension, key2: 'wrongRate', value: d.wrongRate },
        { key1: d.dimension, key2: 'users', value: d.users },
      ]) },
      { section: 'question', rows: report.hardest.flatMap((q) => [
        { key1: q.questionId, key2: 'attempts', value: q.attempts },
        { key1: q.questionId, key2: 'wrongRate', value: q.wrongRate },
      ]) },
      { section: 'must_know', rows: [
        { key1: 'total', key2: '', value: report.mustKnow.total },
        { key1: 'covered', key2: '', value: report.mustKnow.covered },
        { key1: 'coverageRate', key2: '', value: report.mustKnow.coverageRate },
        { key1: 'passRate', key2: '', value: report.mustKnow.passRate },
      ] },
      { section: 'forgetting_curve', rows: report.forgettingCurve.buckets.map((b) => ({ key1: b.label, key2: 'correctRate', value: b.correctRate })) },
    ];
    const csv = toCsv(sections);
    this.deps.audit.append(actor, 'report.export', 'month', { month: m, format: 'csv', rows: csv.split('\r\n').length - 1 }, now.toISOString());
    return { ok: true as const, value: csv, contentType: 'text/csv; charset=utf-8' };
  }

  private sessionsMs(filter: (s: { userId: string; startedAt: string; durationMs: number }) => boolean): number {
    const repo = this.deps.sessions;
    if (!repo) return 0;
    return repo.all().filter((s) => filter(s)).reduce((acc, s) => acc + (s.endedAt ? s.durationMs : 0), 0);
  }

  private learningMinutesPerWeek(monthStart: string, monthEnd: string, inRange: AttemptLite[]): { value: number | null; suppressed: boolean } {
    const k = this.deps.config.limits.aggregateMinUsers;
    const activeUsers = new Set(inRange.map((a) => a.userId));
    if (activeUsers.size < k) return { value: null, suppressed: true };
    const ms = this.sessionsMs((s) => activeUsers.has(s.userId) && this.dateOf(s.startedAt) >= monthStart && this.dateOf(s.startedAt) <= monthEnd);
    const weeks = Math.max(1, Math.ceil((daysBetween(monthStart, monthEnd) + 1) / 7));
    return { value: Math.round((ms / 60000 / activeUsers.size / weeks) * 100) / 100, suppressed: false };
  }

  private collectFeynman(): { submissions: number; approved: number } {
    const rows = this.deps.feynman.all();
    const visible = rows.filter((r) => !this.deps.deleted.isDeleted(r.userId));
    return { submissions: visible.length, approved: visible.filter((r) => r.status === 'approved').length };
  }

  private resolveRange(fromRaw?: string, toRaw?: string, today?: string): { from?: string; to?: string; error?: string } {
    const tz = this.deps.config.timezone;
    const nowDay = today ?? businessDate(this.deps.config.clock.now(), tz);
    const from = fromRaw ?? isoDayAdd(nowDay, -29);
    const to = toRaw ?? nowDay;
    if (!isDay(from) || !isDay(to)) return { error: '日期格式应为 YYYY-MM-DD' };
    if (from > to) return { error: 'from 不能晚于 to' };
    if (daysBetween(from, to) > 400) return { error: '日期窗口不能超过 400 天' };
    return { from, to };
  }
}
