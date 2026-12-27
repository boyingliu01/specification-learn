import type { AppConfig } from '../config.js';
import { businessDate } from '../config.js';
import { grade } from '../domain/question.js';
import type {
  QuestionRepository, RecheckRepository, AttemptRepository, ExamDrawRepository, ExamPassRepository, AuditRepository,
} from '../storage/repositories.js';

export interface RecheckGradeResult {
  total: number;
  judgeable: number;
  correct: number;
  passed: boolean;
  drawStatus: string;
}

export class RecheckGradingService {
  constructor(
    private readonly deps: {
      rechecks: RecheckRepository;
      questions: QuestionRepository;
      attempts: AttemptRepository;
      draws: ExamDrawRepository;
      examPasses: ExamPassRepository;
      audit: AuditRepository;
      grades?: import('../storage/repositories.js').RecheckGradeRepository;
      config: AppConfig;
    },
  ) {}

  gradeAttempt(taskId: number, userId: string, answers: { question_id: string; answer: string | string[] }[]): { ok: true; value: RecheckGradeResult } | { ok: false; status: number; error: string } {
    const { rechecks, questions, attempts, draws, examPasses, audit, config } = this.deps;
    const task = rechecks.get(taskId);
    if (!task || task.userId !== userId) return { ok: false, status: 404, error: '抽考任务不存在' };
    const now = config.clock.now();
    const localMonth = businessDate(now, config.timezone).slice(0, 7);
    const draw = draws.activeFor(localMonth, userId);
    if (!draw || draw.status !== 'pending') return { ok: false, status: 409, error: '该抽考已完成或未抽中' };
    if (JSON.stringify(draw.questionIds) !== JSON.stringify(task.questionIds)) return { ok: false, status: 409, error: '抽考任务与抽签记录不一致' };
    const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
    if (attempts.countByUserSourceSince(userId, 'recheck', since) >= 5) {
      return { ok: false, status: 429, error: '抽考提交 24 小时内次数已达上限' };
    }
    const judgeableIds = task.questionIds.filter((id) => {
      const q = questions.get(id);
      return q && q.status === 'published' && q.type !== 'feynman';
    });
    if (judgeableIds.length === 0) {
      draws.setStatus(draw.id, 'invalid');
      return { ok: false, status: 409, error: '没有可判分题目' };
    }
    const answerById = new Map(answers.map((a) => [a.question_id, a.answer]));
    const snapshots: { questionId: string; correct: boolean }[] = [];
    let correct = 0;
    for (const id of judgeableIds) {
      const q = questions.get(id)!;
      const ans = answerById.get(id);
      const isCorrect = ans !== undefined && grade(q, ans);
      if (isCorrect) correct += 1;
      attempts.insert({
        userId, questionId: id, correct: isCorrect, answer: JSON.stringify(ans ?? ''),
        latencyMs: 0, source: 'recheck', createdAt: now.toISOString(),
      });
      snapshots.push({ questionId: id, correct: isCorrect });
    }
    // snapshot all grades first (atomicity: only after all attempt inserts succeed)
    for (const snap of snapshots) this.deps.grades?.record(taskId, userId, snap.questionId, snap.correct, now.toISOString());
    const passed = correct >= Math.ceil(judgeableIds.length * 0.6);
    const drawStatus = passed ? 'completed' : 'failed';
    draws.setStatus(draw.id, drawStatus);
    if (passed) examPasses.mark(userId, now.toISOString());
    audit.append(userId, 'recheck.grade', String(taskId), { correct, judgeable: judgeableIds.length, passed }, now.toISOString());
    return { ok: true, value: { total: task.questionIds.length, judgeable: judgeableIds.length, correct, passed, drawStatus } };
  }
}
