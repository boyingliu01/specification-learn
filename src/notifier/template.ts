import type { Question } from '../domain/question.js';
import type { NotificationMessage } from './types.js';

/** Learner-facing daily question card. MUST NOT contain answer/explanation. */
export function dailyQuestionMessage(userId: string, q: Question, _businessDate: string): NotificationMessage {
  const options = (q.options ?? []).map((o) => `- ${o}`).join('\n');
  const body = [
    `**${q.prompt}**`,
    options ? `\n${options}` : '',
    `\n依据规范：${q.source}${q.sourceUrl ? `\n规范原文：${q.sourceUrl}` : ''}`,
  ].join('\n');
  return {
    userId,
    kind: 'daily',
    title: q.mustKnow ? '每日一练 · 必考' : '每日一练',
    body,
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

export function recheckMessage(userId: string, count: number, taskId?: number | string): NotificationMessage {
  return {
    userId,
    kind: 'recheck',
    title: '规范抽考',
    body: `请完成 ${count} 道规范小测（约 2 分钟），结果用于你的个人学习记录。`,
    link: taskId !== undefined ? `/#/recheck/${taskId}` : '/#/learn',
  };
}
