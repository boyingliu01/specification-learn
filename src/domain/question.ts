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
  /** Link to the regulation/article this question is based on. */
  sourceUrl: string | null;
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
  'source_url',
]);

export interface ImportError {
  index: number;
  message: string;
}

export interface ImportResult {
  imported: number;
  errors: ImportError[];
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((t) => typeof t === 'string');
}

function checkHeaderFields(o: Record<string, unknown>): string | null {
  for (const key of Object.keys(o)) {
    if (!ALLOWED_IMPORT_FIELDS.has(key)) return `未知字段: ${key}`;
  }
  for (const f of REQUIRED_FIELDS) {
    if (o[f] === undefined || o[f] === null || o[f] === '') return `缺少必填字段: ${f}`;
  }
  return null;
}

function checkTypeAndStatus(o: Record<string, unknown>): string | null {
  const type = o.type;
  if (typeof type !== 'string' || !QUESTION_TYPES.includes(type as QuestionType)) {
    return `非法题型: ${String(type)}`;
  }
  if (o.status !== undefined && o.status !== 'draft') {
    return '导入题目必须为 draft 状态（审核通过后才能发布）';
  }
  return null;
}

function checkDifficulty(o: Record<string, unknown>): string | null {
  const difficulty = Number(o.difficulty);
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 3) {
    return `difficulty 必须为 1-3 的整数: ${String(o.difficulty)}`;
  }
  return null;
}

function checkTextFields(o: Record<string, unknown>): string | null {
  if (typeof o.prompt !== 'string' || typeof o.explanation !== 'string' || typeof o.source !== 'string') {
    return 'prompt/explanation/source 必须为字符串';
  }
  return null;
}

export function normalizeSourceUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'source_url 必须为字符串' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 2048) return { ok: false, error: 'source_url 长度不能超过 2048' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'source_url 仅支持 http/https 链接' };
    }
  } catch {
    return { ok: false, error: 'source_url 不是合法 URL' };
  }
  return { ok: true, value: trimmed };
}

function checkSourceUrl(o: Record<string, unknown>): string | null {
  const result = normalizeSourceUrl(o.source_url);
  return result.ok ? null : result.error;
}

function checkCollections(o: Record<string, unknown>): string | null {
  if (o.tags !== undefined && !isStringArray(o.tags)) return 'tags 必须为字符串数组';
  if (o.options !== undefined && o.options !== null && !isStringArray(o.options)) return 'options 必须为字符串数组';
  return null;
}

function checkOrderingFields(o: Record<string, unknown>): string | null {
  const items = o.items;
  if (!isStringArray(items) || items.length < 2) {
    return 'ordering 题需要 items 字符串数组（至少 2 项）';
  }
  if (!isStringArray(o.answer) || o.answer.length !== items.length) {
    return 'ordering 题 answer 必须为与 items 等长的字符串数组';
  }
  return null;
}

function checkTypeSpecificFields(o: Record<string, unknown>, qtype: QuestionType): string | null {
  if (qtype === 'ordering') return checkOrderingFields(o);
  if (qtype === 'multi' && typeof o.answer !== 'string' && !Array.isArray(o.answer)) {
    return 'multi 题 answer 必须为字符串或字符串数组';
  }
  if (qtype === 'feynman' && o.rubric !== undefined && !isStringArray(o.rubric)) {
    return 'rubric 必须为字符串数组';
  }
  return null;
}

export function validateQuestionInput(raw: unknown): { ok: true; value: Omit<Question, 'createdAt' | 'updatedAt'> } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: '题目必须是对象' };
  }
  const o = raw as Record<string, unknown>;
  const checks = [checkHeaderFields, checkTypeAndStatus, checkDifficulty, checkTextFields, checkSourceUrl, checkCollections];
  for (const check of checks) {
    const error = check(o);
    if (error) return { ok: false, error };
  }
  const qtype = o.type as QuestionType;
  const typeError = checkTypeSpecificFields(o, qtype);
  if (typeError) return { ok: false, error: typeError };
  return { ok: true, value: buildQuestionValue(o, qtype) };
}

function buildQuestionValue(o: Record<string, unknown>, qtype: QuestionType): Omit<Question, 'createdAt' | 'updatedAt'> {
  const src = normalizeSourceUrl(o.source_url);
  const tags = (o.tags === undefined ? [] : o.tags) as string[];
  const options = (o.options === undefined ? null : o.options) as string[] | null;
  return {
    id: String(o.id),
    type: qtype,
    dimension: String(o.dimension),
    difficulty: Number(o.difficulty),
    prompt: String(o.prompt),
    options,
    answer: Array.isArray(o.answer) ? o.answer.map(String) : String(o.answer),
    explanation: String(o.explanation),
    source: String(o.source),
    sourceUrl: src.ok ? src.value : null,
    tags,
    mustKnow: o.must_know === true,
    items: (o.items as string[] | undefined) ?? null,
    rubric: (o.rubric as string[] | undefined) ?? null,
    timeLimitSec: o.time_limit_sec === undefined ? null : Number(o.time_limit_sec),
    status: 'draft',
    version: 1,
    reviewedBy: null,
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

const OPTION_LABEL_PREFIX = /^([A-Za-z0-9]+)\s*[:：.、)]\s*/;

/** Map each full option string (e.g. "B: 走审批") to its leading label ("B"). */
function optionLabelMap(options: string[] | null): Map<string, string> {
  const labels = new Map<string, string>();
  for (const option of options ?? []) {
    const trimmed = option.trim();
    const match = OPTION_LABEL_PREFIX.exec(trimmed);
    if (match) labels.set(trimmed, match[1]!.toUpperCase());
  }
  return labels;
}

/** Normalize a submitted/expected choice so both "B" and "B: 走审批" compare equal. */
function canonicalChoice(value: string, labels: Map<string, string>): string {
  const trimmed = value.trim();
  const mapped = labels.get(trimmed);
  if (mapped) return mapped;
  const match = OPTION_LABEL_PREFIX.exec(trimmed);
  return match ? match[1]!.toUpperCase() : trimmed;
}

export function grade(question: Question, submitted: string | string[]): boolean {
  if (question.type === 'feynman') return false;
  const expected = normalizeAnswer(question.answer);
  const actual = normalizeAnswer(submitted);
  if (expected.length !== actual.length) return false;
  if (question.type === 'ordering') {
    return expected.every((v, i) => v === actual[i]);
  }
  const labels = optionLabelMap(question.options);
  const expectedSet = new Set(expected.map((v) => canonicalChoice(v, labels)));
  const actualSet = new Set(actual.map((v) => canonicalChoice(v, labels)));
  if (expectedSet.size !== actualSet.size) return false;
  return [...expectedSet].every((v) => actualSet.has(v));
}
