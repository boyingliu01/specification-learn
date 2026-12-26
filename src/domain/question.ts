export const QUESTION_TYPES = ['single', 'multi', 'truefalse', 'scenario', 'ordering', 'feynman'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_STATUSES = ['draft', 'review', 'published', 'retired'] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export interface Question {
  id: string;
  type: QuestionType;
  dimension: string;
  difficulty: number;
  prompt: string;
  options: string[] | null;
  answer: string | string[];
  explanation: string;
  source: string;
  tags: string[];
  mustKnow: boolean;
  items: string[] | null;
  rubric: string[] | null;
  timeLimitSec: number | null;
  status: QuestionStatus;
  version: number;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Legal status transitions. */
export const STATUS_TRANSITIONS: Record<QuestionStatus, QuestionStatus[]> = {
  draft: ['review', 'published'],
  review: ['published', 'draft'],
  published: ['retired'],
  retired: [],
};

export function canTransition(from: QuestionStatus, to: QuestionStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

export const REQUIRED_FIELDS = ['id', 'type', 'dimension', 'difficulty', 'prompt', 'answer', 'explanation', 'source'] as const;
export const ALLOWED_IMPORT_FIELDS = new Set<string>([
  ...REQUIRED_FIELDS,
  'options',
  'tags',
  'must_know',
  'items',
  'rubric',
  'time_limit_sec',
]);

export interface ImportError {
  index: number;
  message: string;
}

export interface ImportResult {
  imported: number;
  errors: ImportError[];
}

export function validateQuestionInput(raw: unknown): { ok: true; value: Omit<Question, 'createdAt' | 'updatedAt'> } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: '题目必须是对象' };
  }
  const o = raw as Record<string, unknown>;
  for (const key of Object.keys(o)) {
    if (!ALLOWED_IMPORT_FIELDS.has(key)) return { ok: false, error: `未知字段: ${key}` };
  }
  for (const f of REQUIRED_FIELDS) {
    if (o[f] === undefined || o[f] === null || o[f] === '') return { ok: false, error: `缺少必填字段: ${f}` };
  }
  const type = o.type;
  if (typeof type !== 'string' || !QUESTION_TYPES.includes(type as QuestionType)) {
    return { ok: false, error: `非法题型: ${String(type)}` };
  }
  if (o.status !== undefined && o.status !== 'draft') {
    return { ok: false, error: '导入题目必须为 draft 状态（审核通过后才能发布）' };
  }
  const difficulty = Number(o.difficulty);
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 3) {
    return { ok: false, error: `difficulty 必须为 1-3 的整数: ${String(o.difficulty)}` };
  }
  if (typeof o.prompt !== 'string' || typeof o.explanation !== 'string' || typeof o.source !== 'string') {
    return { ok: false, error: 'prompt/explanation/source 必须为字符串' };
  }
  const tags = o.tags === undefined ? [] : o.tags;
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) return { ok: false, error: 'tags 必须为字符串数组' };
  const options = o.options === undefined ? null : o.options;
  if (options !== null && (!Array.isArray(options) || options.some((t) => typeof t !== 'string'))) {
    return { ok: false, error: 'options 必须为字符串数组' };
  }
  const mustKnow = o.must_know === true;
  const qtype = type as QuestionType;

  if (qtype === 'ordering') {
    const items = o.items;
    const ans = o.answer;
    if (!Array.isArray(items) || items.some((t) => typeof t !== 'string') || items.length < 2) {
      return { ok: false, error: 'ordering 题需要 items 字符串数组（至少 2 项）' };
    }
    if (!Array.isArray(ans) || ans.some((t) => typeof t !== 'string') || ans.length !== items.length) {
      return { ok: false, error: 'ordering 题 answer 必须为与 items 等长的字符串数组' };
    }
  }
  if (qtype === 'multi' && (typeof o.answer !== 'string' && !Array.isArray(o.answer))) {
    return { ok: false, error: 'multi 题 answer 必须为字符串或字符串数组' };
  }
  if (qtype === 'feynman' && o.rubric !== undefined && (!Array.isArray(o.rubric) || o.rubric.some((t) => typeof t !== 'string'))) {
    return { ok: false, error: 'rubric 必须为字符串数组' };
  }
  const answer = Array.isArray(o.answer) ? o.answer.map(String) : String(o.answer);
  return {
    ok: true,
    value: {
      id: String(o.id),
      type: qtype,
      dimension: String(o.dimension),
      difficulty,
      prompt: String(o.prompt),
      options: options as string[] | null,
      answer,
      explanation: String(o.explanation),
      source: String(o.source),
      tags: tags as string[],
      mustKnow,
      items: (o.items as string[] | undefined) ?? null,
      rubric: (o.rubric as string[] | undefined) ?? null,
      timeLimitSec: o.time_limit_sec === undefined ? null : Number(o.time_limit_sec),
      status: 'draft',
      version: 1,
      reviewedBy: null,
    },
  };
}

/** Normalize a submitted answer for comparison. */
export function normalizeAnswer(value: string | string[] | null | undefined): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  const s = String(value).trim();
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
    } catch {
      /* fall through */
    }
  }
  return s.split('|').map((v) => v.trim()).filter(Boolean);
}

export function grade(question: Question, submitted: string | string[]): boolean {
  if (question.type === 'feynman') return false;
  const expected = normalizeAnswer(question.answer);
  const actual = normalizeAnswer(submitted);
  if (expected.length !== actual.length) return false;
  if (question.type === 'ordering') {
    return expected.every((v, i) => v === actual[i]);
  }
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  if (expectedSet.size !== actualSet.size) return false;
  return [...expectedSet].every((v) => actualSet.has(v));
}
