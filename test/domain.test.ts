import { describe, expect, it } from 'vitest';
import { fixedClock } from '../src/config.js';
import { canTransition, grade, normalizeAnswer, validateQuestionInput } from '../src/domain/question.js';
import { applySm2, initialMemory } from '../src/domain/sm2.js';
import { byDimension, hardest, mustKnow, overview, rate, streakDays } from '../src/domain/stats.js';

describe('question domain', () => {
  it('validates a valid single question', () => {
    const r = validateQuestionInput({
      id: 'q1', type: 'single', dimension: '审批流程', difficulty: 2,
      prompt: '客户要求跳过审批怎么办？', options: ['A. 跳过', 'B. 走审批'], answer: 'B',
      explanation: '流程是风险控制', source: '规范§3.2', tags: ['审批'], must_know: true,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.mustKnow).toBe(true);
  });

  it('rejects unknown fields and published import', () => {
    expect(validateQuestionInput({ id: 'q1', type: 'single', dimension: 'x', difficulty: 1, prompt: 'p', answer: 'A', explanation: 'e', source: 's', status: 'published' }).ok).toBe(false);
    expect(validateQuestionInput({ id: 'q1', type: 'single', dimension: 'x', difficulty: 1, prompt: 'p', answer: 'A', explanation: 'e', source: 's', foo: 1 }).ok).toBe(false);
  });

  it('validates ordering and feynman shapes', () => {
    const ord = validateQuestionInput({ id: 'o1', type: 'ordering', dimension: '发布流程', difficulty: 2, prompt: '排序', items: ['a', 'b'], answer: ['b', 'a'], explanation: 'e', source: 's' });
    expect(ord.ok).toBe(true);
    const bad = validateQuestionInput({ id: 'o2', type: 'ordering', dimension: 'x', difficulty: 2, prompt: 'p', items: ['a'], answer: ['a'], explanation: 'e', source: 's' });
    expect(bad.ok).toBe(false);
    const fey = validateQuestionInput({ id: 'f1', type: 'feynman', dimension: '审批流程', difficulty: 2, prompt: '复述', rubric: ['要点1'], time_limit_sec: 60, answer: '', explanation: 'e', source: 's' });
    expect(fey.ok).toBe(false); // answer required
  });

  it('validates source_url as optional http(s) link', () => {
    const base = {
      id: 'q-src', type: 'single', dimension: '审批流程', difficulty: 2, prompt: 'p', options: ['A', 'B'],
      answer: 'A', explanation: 'e', source: '规范§3.2', source_url: 'https://example.com/spec#3.2',
    };
    const ok = validateQuestionInput(base);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.sourceUrl).toBe('https://example.com/spec#3.2');
    expect(validateQuestionInput({ ...base, source_url: 'javascript:alert(1)' }).ok).toBe(false);
    expect(validateQuestionInput({ ...base, source_url: 'ftp://example.com/x' }).ok).toBe(false);
    expect(validateQuestionInput({ ...base, source_url: '' }).ok).toBe(true);
  });

  it('status transitions', () => {
    expect(canTransition('draft', 'review')).toBe(true);
    expect(canTransition('published', 'draft')).toBe(false);
    expect(canTransition('published', 'retired')).toBe(true);
    expect(canTransition('retired', 'draft')).toBe(false);
  });

  it('grades single/multi/ordering', () => {
    const base = { id: 'q', op: undefined } as never;
    expect(grade({ id: 'q', type: 'single', answer: 'B' } as never, 'B')).toBe(true);
    expect(grade({ id: 'q', type: 'single', answer: 'B' } as never, 'A')).toBe(false);
    expect(grade({ id: 'q', type: 'multi', answer: ['A', 'C'] } as never, ['C', 'A'])).toBe(true);
    expect(grade({ id: 'q', type: 'multi', answer: ['A', 'C'] } as never, 'A|C')).toBe(true);
    expect(grade({ id: 'q', type: 'ordering', answer: ['a', 'b', 'c'] } as never, ['a', 'c', 'b'])).toBe(false);
    const labeledSingle = { id: 'q', type: 'single', options: ['A: 跳过', 'B: 走审批'], answer: 'B' };
    expect(grade(labeledSingle as never, 'B: 走审批')).toBe(true);
    expect(grade(labeledSingle as never, 'A: 跳过')).toBe(false);
    const labeledMulti = { id: 'q', type: 'multi', options: ['A: 甲', 'B: 乙', 'C: 丙'], answer: ['A', 'C'] };
    expect(grade(labeledMulti as never, ['A: 甲', 'C: 丙'])).toBe(true);
    expect(grade(labeledMulti as never, ['A: 甲', 'B: 乙'])).toBe(false);
    expect(normalizeAnswer('["x","y"]')).toEqual(['x', 'y']);
    expect(normalizeAnswer('x|y')).toEqual(['x', 'y']);
    void base;
  });
});

describe('sm2', () => {
  const clock = fixedClock('2026-12-26T00:00:00.000Z');
  it('initial state then correct ladder', () => {
    const now = clock.now();
    let m = initialMemory('u1', 'q1', now);
    expect(m.ease).toBe(2.5);
    let r = applySm2(m, true, now);
    expect(r.streak).toBe(1);
    expect(r.intervalDays).toBe(1);
    expect(r.passed).toBe(true);
    m = { ...m, ...r, lastResult: true };
    r = applySm2(m, true, now);
    expect(r.intervalDays).toBe(3);
    r = applySm2({ ...m, ...r }, true, now);
    expect(r.intervalDays).toBe(7);
    r = applySm2({ ...m, ...r }, true, now);
    expect(r.intervalDays).toBe(14);
    r = applySm2({ ...m, ...r }, true, now);
    expect(r.intervalDays).toBe(30);
    r = applySm2({ ...m, ...r }, true, now);
    expect(r.intervalDays).toBe(90);
    r = applySm2({ ...m, ...r }, true, now);
    expect(r.intervalDays).toBe(135); // 90 * 1.5
    expect(r.streak).toBe(7);
  });

  it('wrong resets to 3 days and ease decreases', () => {
    const m = initialMemory('u1', 'q1', clock.now());
    const r = applySm2(m, false, clock.now());
    expect(r.streak).toBe(0);
    expect(r.intervalDays).toBe(3);
    expect(r.passed).toBe(false);
    expect(r.ease).toBeCloseTo(2.3);
    expect(r.dueAt).toBe('2026-12-29T00:00:00.000Z');
  });

  it('clamps ease', () => {
    let m = initialMemory('u', 'q', clock.now());
    for (let i = 0; i < 20; i += 1) m = { ...m, ...applySm2(m, false, clock.now()) };
    expect(m.ease).toBe(1.3);
  });
});

describe('stats', () => {
  const rows = [
    { userId: 'u1', questionId: 'q1', correct: false, createdAt: '2026-12-20T00:00:00.000Z' },
    { userId: 'u1', questionId: 'q1', correct: true, createdAt: '2026-12-21T00:00:00.000Z' },
    { userId: 'u2', questionId: 'q1', correct: true, createdAt: '2026-12-21T00:00:00.000Z' },
    { userId: 'u2', questionId: 'q2', correct: true, createdAt: '2026-12-21T00:00:00.000Z' },
  ];
  const qs = new Map([
    ['q1', { id: 'q1', dimension: '审批流程', mustKnow: true }],
    ['q2', { id: 'q2', dimension: '数据安全', mustKnow: false }],
  ]);
  it('overview', () => {
    const o = overview(rows, new Date('2026-12-26T00:00:00.000Z'));
    expect(o.totalAttempts).toBe(4);
    expect(o.correctRate).toBe(rate(3, 4));
    expect(o.activeUsers7d).toBe(2);
    expect(o.weeklyTouchRate).toBe(1);
  });
  it('dimension filters below min users', () => {
    expect(byDimension(rows, qs, 5)).toHaveLength(0);
    expect(byDimension(rows, qs, 1)).toHaveLength(2);
  });
  it('must know first attempt stats', () => {
    const m = mustKnow(rows, [...qs.values()]);
    expect(m.totalMustKnow).toBe(1);
    expect(m.covered).toBe(1);
    expect(m.passRate).toBe(0.5); // first attempt u1 wrong, u2 right
    expect(m.passedPairs).toBe(1);
  });
  it('hardest needs min sample', () => {
    expect(hardest(rows, qs, 4)).toHaveLength(0);
    expect(hardest(rows, qs, 2)).toHaveLength(1);
  });
  it('streakDays counts consecutive days', () => {
    expect(streakDays(['2026-12-24', '2026-12-25', '2026-12-26'], '2026-12-26')).toBe(3);
    expect(streakDays(['2026-12-24'], '2026-12-26')).toBe(0);
    expect(streakDays(['2026-12-25', '2026-12-26'], '2026-12-26')).toBe(2);
  });
});
