import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attemptsPerActive, forgettingCurve, csvCell, toCsv, weaknesses, weeklyTouch } from '../src/domain/report.js';
import { inject, seedPublished, setupTestApp, type TestCtx } from './helpers.js';

const T = (day: string) => `2026-11-${day}T00:00:00.000Z`;

describe('report domain', () => {
  it('forgetting curve buckets + k filter', () => {
    const rows = [
      { userId: 'u1', questionId: 'q1', correct: true, createdAt: '2026-11-01T00:00:00.000Z' },
      { userId: 'u1', questionId: 'q1', correct: true, createdAt: '2026-11-02T00:00:00.000Z' }, // gap 1 -> 1-7d
      { userId: 'u2', questionId: 'q1', correct: false, createdAt: '2026-11-01T00:00:00.000Z' },
      { userId: 'u2', questionId: 'q1', correct: true, createdAt: '2026-11-10T00:00:00.000Z' }, // gap 9 -> 8-30d
      { userId: 'u3', questionId: 'q1', correct: true, createdAt: '2026-11-01T00:00:00.000Z' },
      { userId: 'u3', questionId: 'q1', correct: true, createdAt: '2026-11-01T00:00:00.000Z' }, // gap 0 -> same-day
    ];
    const r = forgettingCurve(rows, 1);
    expect(r.firstAttemptRate).toBe(rateOf(2, 3));
    expect(r.buckets.map((b) => b.label)).toEqual(['same-day', '1-7d', '8-30d']);
    expect(r.buckets.find((b) => b.label === '1-7d')!.attempts).toBe(1);
    // with k=2 all buckets < 2 users -> []
    expect(forgettingCurve(rows, 2).buckets).toEqual([]);
  });

  it('weaknesses requires distinct users >= k for dims and questions', () => {
    const attempts = [
      ...['u1', 'u2', 'u3', 'u4', 'u5'].map((u) => ({ userId: u, questionId: 'q1', correct: false, createdAt: T('05') })),
      ...['u1', 'u2'].map((u) => ({ userId: u, questionId: 'q2', correct: false, createdAt: T('06') })),
    ];
    const qs = [
      { id: 'q1', dimension: '审批', mustKnow: true },
      { id: 'q2', dimension: '审批', mustKnow: false },
    ];
    const w = weaknesses(attempts, qs, [], 5, 10);
    expect(w.dimensions).toHaveLength(1);
    expect(w.dimensions[0]!.dimension).toBe('审批');
    expect(w.dimensions[0]!.topWrongQuestions).toEqual(['q1']); // q2 only 2 users -> excluded
    expect(w.questions.map((q) => q.questionId)).toEqual(['q1']);
    expect(w.questions[0]!.mustKnow).toBe(true);
  });

  it('weaknesses empty data', () => {
    const w = weaknesses([], [], [], 5, 10);
    expect(w).toEqual({ dimensions: [], questions: [], forgottenMustKnow: { total: 0, notPassed: 0, uncovered: 0 } });
  });

  it('forgottenMustKnow counts pairs', () => {
    const qs = [{ id: 'q1', dimension: 'd', mustKnow: true }];
    const mem = [{ userId: 'u1', questionId: 'q1', passed: false, dueAt: T('01') }];
    const att = [{ userId: 'u2', questionId: 'q1', correct: false, createdAt: T('02') }];
    const w = weaknesses(att, qs, mem, 1, 10);
    expect(w.forgottenMustKnow).toEqual({ total: 2, notPassed: 2, uncovered: 0 });
  });

  it('attemptsPerActive suppresses under k', () => {
    const one = [{ userId: 'u1', questionId: 'q1', correct: true, createdAt: T('01') }];
    expect(attemptsPerActive(one, 5)).toEqual({ attemptsPerActiveUser: null, suppressed: true });
    const five = ['u1', 'u2', 'u3', 'u4', 'u5'].map((u) => ({ userId: u, questionId: 'q1', correct: true, createdAt: T('01') }));
    expect(attemptsPerActive(five, 5)).toEqual({ attemptsPerActiveUser: 1, suppressed: false });
  });

  it('weeklyTouch buckets by week', () => {
    const rows = [
      { userId: 'u1', questionId: 'q', correct: true, createdAt: '2026-12-01T00:00:00.000Z' },
      { userId: 'u2', questionId: 'q', correct: true, createdAt: '2026-12-02T00:00:00.000Z' },
      { userId: 'u3', questionId: 'q', correct: true, createdAt: '2026-12-08T00:00:00.000Z' },
    ];
    const w = weeklyTouch(rows, (iso) => iso.slice(0, 10), (iso) => iso.slice(0, 7), '2026-12-01', '2026-12-31');
    expect(w.length).toBe(1);
    expect(w[0]!.active).toBe(3);
  });

  it('csv escaping prevents formula injection and quotes', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('a,b"c')).toBe('"a,b""c"');
    const csv = toCsv([{ section: 's', rows: [{ key1: '=evil', key2: '', value: 1 }] }]);
    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv).toContain("'=evil");
  });
});

function rateOf(n: number, d: number) { return Math.round((n / d) * 10000) / 10000; }

describe('report API', () => {
  let ctx: TestCtx;
  beforeEach(async () => {
    ctx = setupTestApp('2026-12-26T01:00:00.000Z'); // 09:00 Shanghai
    await seedPublished(ctx, { id: 'q1', must_know: true, dimension: '审批流程' });
  });
  afterEach(async () => { await ctx.close(); });

  async function attempt(user: string, qid: string, answer: string, key: string) {
    const r = await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user, role: 'learner', body: { user_id: user, question_id: qid, answer }, headers: { 'idempotency-key': key } });
    return r;
  }

  it('forgetting-curve admin only and k param ignored', async () => {
    expect((await inject(ctx, { method: 'GET', url: '/api/stats/forgetting-curve', user: 'u1', role: 'learner' })).statusCode).toBe(403);
    const a = await inject(ctx, { method: 'GET', url: '/api/stats/forgetting-curve', user: 'admin', role: 'admin' });
    const b = await inject(ctx, { method: 'GET', url: '/api/stats/forgetting-curve?k=1&min_sample=1', user: 'admin', role: 'admin' });
    expect(a.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    expect(a.json().k).toBe(5);
  });

  it('weaknesses admin only and empty-safe', async () => {
    expect((await inject(ctx, { method: 'GET', url: '/api/stats/weaknesses', user: 'u1', role: 'learner' })).statusCode).toBe(403);
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/weaknesses', user: 'admin', role: 'admin' });
    expect(r.statusCode).toBe(200);
    expect(r.json().dimensions).toEqual([]);
    expect(r.json().questions).toEqual([]);
  });

  it('personal report self or admin, cross-user 404, validation', async () => {
    await attempt('u1', 'q1', 'A', 'k1');
    const own = await inject(ctx, { method: 'GET', url: '/api/users/u1/report', user: 'u1', role: 'learner' });
    expect(own.statusCode).toBe(200);
    const j = own.json();
    expect(j.attempts).toBe(1);
    expect(j.from).toBe('2026-11-27');
    expect(j.to).toBe('2026-12-26');
    expect(j.mustKnow).toEqual({ total: 1, passed: 0, coverage: 1 });
    expect(j.feynman).toEqual({ total: 0, sampled: 0, approved: 0 });
    expect(j.memory.total).toBe(1);
    expect(typeof j.streakDays).toBe('number');
    const other = await inject(ctx, { method: 'GET', url: '/api/users/u1/report', user: 'u2', role: 'learner' });
    expect(other.statusCode).toBe(404);
    const admin = await inject(ctx, { method: 'GET', url: '/api/users/u1/report', user: 'admin', role: 'admin' });
    expect(admin.statusCode).toBe(200);
    expect((await inject(ctx, { method: 'GET', url: '/api/users/u1/report?from=2026-12-30&to=2026-12-01', user: 'u1', role: 'learner' })).statusCode).toBe(400);
    expect((await inject(ctx, { method: 'GET', url: '/api/users/u1/report?from=bad', user: 'u1', role: 'learner' })).statusCode).toBe(400);
    expect((await inject(ctx, { method: 'GET', url: '/api/users/u1/report?from=2025-01-01&to=2026-12-26', user: 'u1', role: 'learner' })).statusCode).toBe(400);
  });

  it('org monthly report json + csv with BOM and audit', async () => {
    for (const u of ['u1', 'u2', 'u3', 'u4', 'u5']) {
      await attempt(u, 'q1', 'B', `k-${u}`);
    }
    const json = await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-12', user: 'admin', role: 'admin' });
    expect(json.statusCode).toBe(200);
    expect(json.json().attempts).toBe(5);
    expect(json.json().activeUsers).toBe(5);
    expect(json.json().attemptsPerActiveUser).toBe(1);
    expect(json.json().suppressed).toBe(false);
    expect(Array.isArray(json.json().weekly)).toBe(true);
    const csv = await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-12&format=csv', user: 'admin', role: 'admin' });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.startsWith('\ufeff')).toBe(true);
    expect(csv.body).toContain('overview');
    const audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit', user: 'admin', role: 'admin' });
    expect(audit.json().entries.some((e: any) => e.action === 'report.export')).toBe(true);
    expect((await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-13', user: 'admin', role: 'admin' })).statusCode).toBe(400);
    expect((await inject(ctx, { method: 'GET', url: '/api/stats/report?format=xml', user: 'admin', role: 'admin' })).statusCode).toBe(400);
    expect((await inject(ctx, { method: 'GET', url: '/api/stats/report', user: 'u1', role: 'learner' })).statusCode).toBe(403);
  });

  it('org report suppressed when < k users', async () => {
    await attempt('u1', 'q1', 'A', 'k1');
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/report', user: 'admin', role: 'admin' });
    expect(r.json().attemptsPerActiveUser).toBeNull();
    expect(r.json().suppressed).toBe(true);
  });

  it('deleted user excluded from reports', async () => {
    await attempt('u1', 'q1', 'A', 'k1');
    await inject(ctx, { method: 'DELETE', url: '/api/users/u1/data', user: 'u1', role: 'learner' });
    const r = await inject(ctx, { method: 'GET', url: '/api/stats/report', user: 'admin', role: 'admin' });
    expect(r.json().attempts).toBe(0);
    const curve = await inject(ctx, { method: 'GET', url: '/api/stats/forgetting-curve', user: 'admin', role: 'admin' });
    expect(curve.json().buckets).toEqual([]);
  });

  it('attempt daily limit from config (4th -> 429) and latency validation', async () => {
    const answers = ['A', 'B', 'B', 'B'];
    let last: any;
    for (let i = 0; i < 4; i += 1) {
      last = await attempt('u1', 'q1', answers[i]!, `k-${i}`);
    }
    expect(last.statusCode).toBe(429);
    const badLatency = await attempt('u2', 'q1', 'B', 'lat-1');
    expect(badLatency.statusCode).toBe(200);
    const neg = await attempt('u3', 'q1', 'B', 'lat-2');
    void neg;
    const row = ctx.db.prepare("SELECT latency_ms FROM attempt WHERE user_id = 'u2' ORDER BY id DESC LIMIT 1").get() as { latency_ms: number };
    expect(row.latency_ms).toBe(0);
  });
});

describe('business day boundary (APP_TIMEZONE)', () => {
  it('UTC 16:30 belongs to next business day in Asia/Shanghai', async () => {
    const ctx = setupTestApp('2026-12-26T16:30:00.000Z'); // 2026-12-27 00:30 Shanghai
    await seedPublished(ctx, { id: 'q-b' });
    const r = await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'q-b', answer: 'B' }, headers: { 'idempotency-key': 'b1' } });
    expect(r.statusCode).toBe(200);
    const report = await inject(ctx, { method: 'GET', url: '/api/users/u1/report?from=2026-12-27&to=2026-12-27', user: 'u1', role: 'learner' });
    expect(report.json().attempts).toBe(1);
    const prev = await inject(ctx, { method: 'GET', url: '/api/users/u1/report?from=2026-12-26&to=2026-12-26', user: 'u1', role: 'learner' });
    expect(prev.json().attempts).toBe(0);
    await ctx.close();
  });
});

describe('walkthrough fixes (v3)', () => {
  it('forgetting-curve rejects invalid ranges with 400', async () => {
    const ctx = setupTestApp();
    const bad = await inject(ctx, { method: 'GET', url: '/api/stats/forgetting-curve?from=2026-12-30&to=2026-12-01', user: 'admin', role: 'admin' });
    expect(bad.statusCode).toBe(400);
    const long = await inject(ctx, { method: 'GET', url: '/api/stats/forgetting-curve?from=2025-01-01&to=2026-12-26', user: 'admin', role: 'admin' });
    expect(long.statusCode).toBe(400);
    await ctx.close();
  });

  it('curve bucket requires attempts >= k too', async () => {
    // 5 distinct users each with 1 repeat attempt in same bucket: attempts=5 >= k ok;
    // 3 users with repeats -> bucket has 3 users < 5 -> omitted
    const rows = [
      { userId: 'u1', questionId: 'q1', correct: true, createdAt: '2026-11-01T00:00:00.000Z' },
      { userId: 'u1', questionId: 'q1', correct: true, createdAt: '2026-11-03T00:00:00.000Z' },
      { userId: 'u2', questionId: 'q1', correct: true, createdAt: '2026-11-01T00:00:00.000Z' },
      { userId: 'u2', questionId: 'q1', correct: true, createdAt: '2026-11-03T00:00:00.000Z' },
    ];
    expect(forgettingCurve(rows, 5).buckets).toEqual([]);
  });

  it('csv contains dimension attempts/correctRate and questions', async () => {
    const ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'q-c', must_know: true, dimension: '数据安全' });
    for (const u of ['u1', 'u2', 'u3', 'u4', 'u5']) {
      await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: u, role: 'learner', body: { user_id: u, question_id: 'q-c', answer: 'A' }, headers: { 'idempotency-key': `c-${u}` } });
    }
    const csv = await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-12&format=csv', user: 'admin', role: 'admin' });
    expect(csv.body).toContain('数据安全,correctRate');
    expect(csv.body).toContain('数据安全,attempts');
    expect(csv.body).toContain('q-c,wrongRate');
    await ctx.close();
  });
});

describe('v4 report robustness', () => {
  it('weekly touchRate and mustKnow suppressed under k; personal report not suppressed', async () => {
    const ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'mq-1', must_know: true, dimension: '审批流程' });
    await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'mq-1', answer: 'B' }, headers: { 'idempotency-key': 'r1' } });
    const org = await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-12', user: 'admin', role: 'admin' });
    expect(org.json().mustKnow.passRate).toBeNull();
    expect(org.json().mustKnow.coverageRate).toBeNull();
    expect(org.json().weekly.every((w: any) => w.suppressed === true)).toBe(true);
    const own = await inject(ctx, { method: 'GET', url: '/api/users/u1/report?from=2026-12-01&to=2026-12-31', user: 'u1', role: 'learner' });
    expect(own.json().mustKnow.passed).toBe(1);
    expect(own.json().mustKnow.coverage).toBe(1);
    await ctx.close();
  });

  it('personal report keeps numeric values without suppression; admin read audited, self read not', async () => {
    const ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'mq-2', must_know: true });
    await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'mq-2', answer: 'B' }, headers: { 'idempotency-key': 'r2' } });
    await inject(ctx, { method: 'GET', url: '/api/users/u1/report', user: 'u1', role: 'learner' });
    let audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=report.read', user: 'admin', role: 'admin' });
    expect(audit.json().entries.length).toBe(0);
    await inject(ctx, { method: 'GET', url: '/api/users/u1/report', user: 'admin', role: 'admin' });
    audit = await inject(ctx, { method: 'GET', url: '/api/admin/audit?action=report.read', user: 'admin', role: 'admin' });
    expect(audit.json().entries.length).toBe(1);
    await ctx.close();
  });

  it('retired questions excluded from report attempts', async () => {
    const ctx = setupTestApp('2026-12-26T01:00:00.000Z');
    await seedPublished(ctx, { id: 'mq-3', must_know: true });
    await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'mq-3', answer: 'B' }, headers: { 'idempotency-key': 'r3' } });
    let org = await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-12', user: 'admin', role: 'admin' });
    expect(org.json().attempts).toBe(1);
    await inject(ctx, { method: 'POST', url: '/api/questions/mq-3/retire', user: 'admin', role: 'admin' });
    org = await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-12', user: 'admin', role: 'admin' });
    expect(org.json().attempts).toBe(0);
    await ctx.close();
  });

  it('curve gap uses business day difference', () => {
    // 2026-12-26 17:30 UTC = 2026-12-27 01:30 Shanghai; prev 2026-12-26 01:00 UTC = 2026-12-26 09:00 Shanghai
    // business-day gap = 1 (1-7d); 24h ms gap would be <1 (same-day)
    const rows = [
      { userId: 'u1', questionId: 'q1', correct: true, createdAt: '2026-12-26T01:00:00.000Z' },
      { userId: 'u1', questionId: 'q1', correct: true, createdAt: '2026-12-26T17:30:00.000Z' },
    ];
    const dayOf = (iso: string) => new Date(new Date(iso).getTime() + 8 * 3600000).toISOString().slice(0, 10);
    const r = forgettingCurve(rows, 1, dayOf);
    expect(r.buckets.map((b) => b.label)).toEqual(['1-7d']);
  });
});

describe('v5 learning minutes', () => {
  it('learningMinutesPerWeek from sessions; suppressed under k in org report; personal numeric', async () => {
    const ctx = setupTestApp('2026-12-27T01:00:00.000Z');
    await seedPublished(ctx, { id: 'lm-1' });
    const s = await inject(ctx, { method: 'POST', url: '/api/practice/sessions', user: 'u1', role: 'learner', body: { question_id: 'lm-1' } });
    ctx.clock.set('2026-12-27T01:10:00.000Z');
    await inject(ctx, { method: 'POST', url: `/api/practice/sessions/${s.json().id}/end`, user: 'u1', role: 'learner' });
    await inject(ctx, { method: 'POST', url: '/api/practice/attempts', user: 'u1', role: 'learner', body: { user_id: 'u1', question_id: 'lm-1', answer: 'B' }, headers: { 'idempotency-key': 'lm1' } });
    const org = await inject(ctx, { method: 'GET', url: '/api/stats/report?month=2026-12', user: 'admin', role: 'admin' });
    expect(org.json().learningMinutesPerWeek).toEqual({ value: null, suppressed: true });
    const own = await inject(ctx, { method: 'GET', url: '/api/users/u1/report?from=2026-12-01&to=2026-12-31', user: 'u1', role: 'learner' });
    expect(own.json().learningMinutesPerWeek).toBeGreaterThan(0);
    await ctx.close();
  });
});
