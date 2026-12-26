import type { AppConfig } from '../config.js';
import type { LearningSessionRepository } from '../storage/repositories.js';

const MAX_SESSION_MS = 30 * 60 * 1000;

export class SessionService {
  constructor(private readonly deps: { sessions: LearningSessionRepository; config: AppConfig }) {}

  start(userId: string, questionId: string | null, source: string): { id: number; started_at: string } {
    const now = this.deps.config.clock.now();
    const nowIso = now.toISOString();
    // 单活跃会话：自动结束该用户其它未结束会话
    for (const s of this.deps.sessions.openSessions(userId)) {
      const started = new Date(s.startedAt).getTime();
      const duration = Math.min(Math.max(0, now.getTime() - started), MAX_SESSION_MS);
      this.deps.sessions.end(s.id, nowIso, duration);
    }
    const id = this.deps.sessions.insert({ userId, questionId, startedAt: nowIso, source, createdAt: nowIso });
    return { id, started_at: nowIso };
  }

  end(userId: string, id: number): { ok: true; value: { id: number; duration_ms: number } } | { ok: false; status: number; error: string } {
    const s = this.deps.sessions.get(id);
    if (!s || s.userId !== userId) return { ok: false, status: 404, error: '会话不存在' };
    if (s.endedAt) return { ok: true, value: { id, duration_ms: s.durationMs } };
    const now = this.deps.config.clock.now();
    const started = new Date(s.startedAt).getTime();
    const duration = Math.min(Math.max(0, now.getTime() - started), MAX_SESSION_MS);
    this.deps.sessions.end(id, now.toISOString(), duration);
    return { ok: true, value: { id, duration_ms: duration } };
  }

  list(userId: string, limit = 20) {
    return this.deps.sessions.byUser(userId, limit).map((s) => ({
      id: s.id, question_id: s.questionId, started_at: s.startedAt, ended_at: s.endedAt, duration_ms: s.durationMs, source: s.source,
    }));
  }
}
