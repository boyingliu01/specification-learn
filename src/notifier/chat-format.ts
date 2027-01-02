// @no-test-required: covered by test/chat.test.ts integration and unit cases
import type { Question } from '../domain/question.js';

export type ChatCommand =
  | 'help' | 'daily' | 'next' | 'skip' | 'recheck' | 'resume' | 'source' | 'progress' | 'quit';

export interface ChatInboundMessage {
  messageId: string;
  staffUserId: string;
  text: string;
}

export type ParsedChatAnswer =
  | { ok: true; answer: string | string[] }
  | { ok: false; error: string };

const OPTION_PREFIX = /^([A-Za-z0-9]+)\s*[:：.、)]\s*/;

export function answerInstruction(q: Question): string {
  if (q.type === 'ordering') return '请按正确顺序回复序号（如 2,1,3）。';
  if (q.type === 'multi') return '请回复所有正确选项字母（如 AC）。';
  if (q.type === 'truefalse') return '请回复「正确」或「错误」（也可回复 对/错）。';
  if (q.type === 'feynman') return '请直接回复你的理解（文字）。';
  return '请直接回复选项字母（如 A）。';
}

export function renderQuestionBody(q: Question, opts: { prefix?: string; allowSkip?: boolean } = {}): string {
  const lines: string[] = [];
  if (opts.prefix) lines.push(opts.prefix, '');
  lines.push(`主题：${q.dimension}${q.mustKnow ? ' · 必考' : ''}`);
  lines.push(`依据规范：${q.source}${q.sourceUrl ? `\n规范原文：${q.sourceUrl}` : ''}`);
  lines.push('', q.prompt);
  if (q.options?.length) lines.push('', ...q.options.map((o) => `- ${o}`));
  if (q.type === 'ordering' && q.items?.length) {
    lines.push('', ...q.items.map((item, index) => `${index + 1}. ${item}`));
  }
  lines.push('', answerInstruction(q));
  if (opts.allowSkip !== false) lines.push('回复「出处」查看规范，回复「跳过」换一题。');
  return lines.join('\n');
}

export function chatHelpText(): string {
  return [
    '规范学习助手可用命令：',
    '「今日一练」开始每日一题',
    '「下一题」继续下一题',
    '「跳过」跳过当前题',
    '「抽考」/「继续抽考」开始或继续抽考',
    '「继续」重发当前题目',
    '「出处」查看当前题依据规范',
    '「我的进度」查看学习进度',
    '「退出」结束当前练习',
    '「帮助」查看本说明',
    '',
    '直接回复答案即可作答：单选回复 A/B，多选回复 AC，判断回复 对/错，排序回复序号（如 2,1,3）。',
  ].join('\n');
}

const COMMAND_ALIASES: Record<string, ChatCommand> = {
  帮助: 'help', help: 'help', '?': 'help', '？': 'help',
  今日一练: 'daily', 每日一练: 'daily', 开始学习: 'daily', 开始: 'daily', 学习: 'daily', daily: 'daily',
  下一题: 'next', 换一题: 'next', next: 'next',
  跳过: 'skip', skip: 'skip',
  抽考: 'recheck', 开始抽考: 'recheck', 继续抽考: 'recheck', recheck: 'recheck',
  继续: 'resume', resume: 'resume',
  出处: 'source', 规范: 'source', 规范原文: 'source', source: 'source',
  我的进度: 'progress', 进度: 'progress', progress: 'progress',
  退出: 'quit', 暂停: 'quit', quit: 'quit', stop: 'quit',
};

function cleanText(raw: string): string {
  return raw.trim().replace(/^[「『"'“”]+|[」』"'“”。.!！?？]+$/g, '').trim();
}

export function parseChatCommand(raw: string): ChatCommand | null {
  const key = cleanText(raw).toLowerCase();
  return COMMAND_ALIASES[key] ?? null;
}

function optionLabels(options: string[] | null): string[] {
  return (options ?? [])
    .map((opt) => OPTION_PREFIX.exec(opt.trim())?.[1]?.toUpperCase())
    .filter((label): label is string => Boolean(label));
}

function booleanAnswer(raw: string, options: string[]): string | undefined {
  const yes = ['对', '正确', '是', '√', 'TRUE', 'T', '1'];
  const no = ['错', '错误', '否', '×', 'FALSE', 'F', '0'];
  const upper = raw.toUpperCase();
  const pick = (wantYes: boolean) => {
    const found = options.find((opt) => opt.includes(wantYes ? '正确' : '错误'));
    if (found) return found;
    return wantYes ? '正确' : '错误';
  };
  if (yes.includes(upper)) return pick(true);
  if (no.includes(upper)) return pick(false);
  return undefined;
}

function parseSingle(q: Question, raw: string): ParsedChatAnswer {
  const options = q.options ?? [];
  const upper = raw.toUpperCase();
  const label = optionLabels(options).find((item) => item === upper);
  if (label) return { ok: true, answer: label };
  const exact = options.find((opt) => opt.trim() === raw);
  if (exact) return { ok: true, answer: exact };
  if (q.type === 'truefalse') {
    const mapped = booleanAnswer(raw, options);
    if (mapped) return { ok: true, answer: mapped };
  }
  return { ok: false, error: `无法识别答案。${answerInstruction(q)}` };
}

function parseMulti(q: Question, raw: string): ParsedChatAnswer {
  const options = q.options ?? [];
  const labels = optionLabels(options);
  const compact = raw.replace(/[\s,，、;；/|]+/g, '').replace(/^["'“”]+|["'“”。]+$/g, '');
  if (/^[A-Za-z]+$/.test(compact)) {
    const letters = [...new Set(compact.toUpperCase().split(''))];
    if (letters.length > 0 && letters.every((letter) => labels.includes(letter))) {
      return { ok: true, answer: letters };
    }
  }
  const parts = raw.split(/[,，、;；\n|]+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2 && parts.every((part) => options.includes(part))) {
    return { ok: true, answer: parts };
  }
  return { ok: false, error: `无法识别答案。${answerInstruction(q)}` };
}

function parseOrderingNumbers(items: string[], raw: string): string[] | undefined {
  const digitsOnly = /^\d+$/.test(raw) && raw.length === items.length;
  const tokens = digitsOnly ? raw.split('') : raw.split(/[\s,，、;；>→-]+/).filter(Boolean);
  if (tokens.length !== items.length) return undefined;
  const numbers = tokens.map((token) => Number(token));
  if (!numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= items.length)) return undefined;
  if (new Set(numbers).size !== items.length) return undefined;
  return numbers.map((n) => items[n - 1]!);
}

function parseOrderingText(items: string[], raw: string): string[] | undefined {
  const parts = raw.split(/[,，、;；>\n]+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length !== items.length) return undefined;
  if (!parts.every((part) => items.includes(part))) return undefined;
  return parts;
}

function parseOrdering(q: Question, raw: string): ParsedChatAnswer {
  const items = q.items ?? [];
  const answer = parseOrderingNumbers(items, raw) ?? parseOrderingText(items, raw);
  if (answer) return { ok: true, answer };
  return { ok: false, error: `无法识别答案。${answerInstruction(q)}` };
}

export function parseChatAnswer(q: Question, raw: string): ParsedChatAnswer {
  const text = raw.trim();
  if (!text) return { ok: false, error: `请回复答案。${answerInstruction(q)}` };
  if (q.type === 'ordering') return parseOrdering(q, text);
  if (q.type === 'multi') return parseMulti(q, text);
  if (q.type === 'feynman') return { ok: true, answer: text };
  return parseSingle(q, text);
}

export function formatAnswerValue(value: unknown): string {
  return Array.isArray(value) ? value.join(' → ') : String(value ?? '');
}
