import type { AttemptRepository, MemoryRepository, QuestionRepository, UserDeletedRepository } from '../storage/repositories.js';
import { toLearnerQuestion } from './practice-service.js';

export class RecommendService {
  constructor(
    private readonly deps: {
      questions: QuestionRepository;
      memory: MemoryRepository;
      attempts: AttemptRepository;
      deleted: UserDeletedRepository;
      clock: { now(): Date };
    },
  ) {}

  recommend(userId: string): { items: ReturnType<typeof toLearnerQuestion>[]; reason: { due: number; weak: number; fresh: number } } {
    const { questions, memory, attempts, deleted, clock } = this.deps;
    const now = clock.now();
    const empty = { items: [], reason: { due: 0, weak: 0, fresh: 0 } };
    if (deleted.isDeleted(userId)) return empty;
    const published = questions.list({ status: 'published' }).filter((q) => q.type !== 'feynman');
    const byId = new Map(published.map((q) => [q.id, q]));
    const states = memory.byUser(userId);
    const passed = new Set(states.filter((s) => s.passed).map((s) => s.questionId));

    // 1) due (must_know first)
    const dueStates = states
      .filter((s) => new Date(s.dueAt).getTime() <= now.getTime() && byId.has(s.questionId))
      .map((s) => byId.get(s.questionId)!)
      .sort((a, b) => Number(b.mustKnow) - Number(a.mustKnow));
    const due = dueStates.slice(0, 10);

    // 2) weak: top wrongRate dimension
    const attemptsByUser = attempts.byUser(userId);
    const dimAgg = new Map<string, { attempts: number; wrong: number }>();
    for (const a of attemptsByUser) {
      const q = byId.get(a.questionId);
      if (!q) continue;
      const cur = dimAgg.get(q.dimension) ?? { attempts: 0, wrong: 0 };
      cur.attempts += 1;
      if (!a.correct) cur.wrong += 1;
      dimAgg.set(q.dimension, cur);
    }
    const weakDims = [...dimAgg.entries()]
      .map(([dim, v]) => ({ dim, wrongRate: v.attempts === 0 ? 0 : v.wrong / v.attempts }))
      .sort((a, b) => b.wrongRate - a.wrongRate);
    const topDim = weakDims[0]?.dim;
    const used = new Set(due.map((q) => q.id));
    const weak = topDim
      ? published.filter((q) => q.dimension === topDim && !passed.has(q.id) && !used.has(q.id)).slice(0, Math.max(0, 10 - due.length))
      : [];
    for (const q of weak) used.add(q.id);

    // 3) fresh: never attempted, excluding used
    const weakDimsSet = new Set(weakDims.slice(0, 3).map((w) => w.dim));
    const fresh = published
      .filter((q) => !used.has(q.id) && !passed.has(q.id))
      .sort((a, b) => Number(weakDimsSet.has(b.dimension)) - Number(weakDimsSet.has(a.dimension)))
      .slice(0, Math.max(0, 10 - due.length - weak.length));

    return {
      items: [...due, ...weak, ...fresh].map(toLearnerQuestion),
      reason: { due: due.length, weak: weak.length, fresh: fresh.length },
    };
  }
}
