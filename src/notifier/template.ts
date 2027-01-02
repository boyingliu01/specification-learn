import type { Question } from '../domain/question.js';
import type { NotificationMessage } from './types.js';
import { renderQuestionBody } from './chat-format.js';

/** Learner-facing daily question card. MUST NOT contain answer/explanation. */
export function dailyQuestionMessage(userId: string, q: Question, _businessDate: string): NotificationMessage {
  return {
    userId,
    kind: 'daily',
    title: q.mustKnow ? '每日一练 · 必考' : '每日一练',
    body: renderQuestionBody(q, { prefix: q.mustKnow ? '【每日一练 · 必考】' : '【每日一练】' }),
    link: `/#/practice?question=${q.id}`,
  };
}

export function reminderMessage(userId: string, dueCount: number): NotificationMessage {
  return {
    userId,
    kind: 'reminder',
    title: '复习提醒',
    body: `你有 ${dueCount} 道题到了复习时间，花 1 分钟再遇一次。`,
    link: '/#/practice',
  };
}

export function recheckMessage(
  userId: string, count: number, taskId?: number | string, firstQuestion?: Question,
): NotificationMessage {
  const intro = `请完成 ${count} 道规范小测（约 2 分钟），结果用于你的个人学习记录。`;
  const body = firstQuestion
    ? `${intro}\n\n${renderQuestionBody(firstQuestion, { prefix: `【规范抽考 第 1/${count} 题】`, allowSkip: false })}\n\n回复答案开始作答；回复「抽考」可重新查看当前题。`
    : `${intro}\n\n回复「抽考」开始作答；也可点击链接在网页作答。`;
  return {
    userId,
    kind: 'recheck',
    title: '规范抽考',
    body,
    link: taskId !== undefined ? `/#/recheck/${taskId}` : '/#/learn',
  };
}
