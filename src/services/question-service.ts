import type { Question, QuestionStatus } from '../domain/question.js';
import { canTransition, normalizeSourceUrl, validateQuestionInput } from '../domain/question.js';
import type { QuestionRepository, AuditRepository } from '../storage/repositories.js';

export interface ValidationFailure {
  ok: false;
  status: number;
  error: string;
  errors?: { index: number; message: string }[];
}
export type ServiceResult<T> = { ok: true; value: T } | ValidationFailure;

export class QuestionService {
  constructor(
    private readonly questions: QuestionRepository,
    private readonly audit: AuditRepository,
    private readonly clock: { now(): Date },
  ) {}

  create(raw: unknown, actor: string): ServiceResult<Question> {
    const validated = validateQuestionInput(raw);
    if (!validated.ok) return { ok: false, status: 400, error: validated.error };
    const existing = this.questions.get(validated.value.id);
    if (existing) return { ok: false, status: 409, error: '题目 ID 已存在' };
    const now = this.clock.now().toISOString();
    const q: Question = { ...validated.value, createdAt: now, updatedAt: now };
    this.questions.insert(q);
    this.audit.append(actor, 'question.create', q.id, { status: q.status }, now);
    return { ok: true, value: q };
  }

  get(id: string): Question | undefined {
    return this.questions.get(id);
  }

  list(filter: { status?: string; dimension?: string; type?: string; mustKnow?: boolean; difficulty?: number; tag?: string }): Question[] {
    let out = this.questions.list(filter);
    if (filter.difficulty !== undefined) out = out.filter((q) => q.difficulty === filter.difficulty);
    if (filter.tag !== undefined) out = out.filter((q) => q.tags.includes(filter.tag!));
    return out;
  }

  update(id: string, patch: Record<string, unknown>, actor: string): ServiceResult<Question> {
    const q = this.questions.get(id);
    if (!q) return { ok: false, status: 404, error: '题目不存在' };
    const now = this.clock.now().toISOString();
    if (patch.status !== undefined) {
      const next = patch.status as QuestionStatus;
      if (q.status === 'published' && next !== 'retired') {
        return { ok: false, status: 409, error: 'published 题目不可编辑，需先 retired 再新建版本' };
      }
      if (!canTransition(q.status, next)) {
        return { ok: false, status: 409, error: `非法状态转换: ${q.status} → ${next}` };
      }
      q.status = next;
      q.reviewedBy = actor;
    } else if (q.status === 'published') {
      return { ok: false, status: 409, error: 'published 题目不可编辑，需先 retired 再新建版本' };
    }
    const applied = applyEditablePatch(q, patch);
    if (!applied.ok) return { ok: false, status: 400, error: applied.error };
    q.updatedAt = now;
    q.version += 1;
    this.questions.update(q);
    this.audit.append(actor, 'question.update', id, { status: q.status, version: q.version }, now);
    return { ok: true, value: q };
  }

  remove(id: string, actor: string): ServiceResult<null> {
    const q = this.questions.get(id);
    if (!q) return { ok: false, status: 404, error: '题目不存在' };
    if (q.status !== 'draft') return { ok: false, status: 409, error: '仅 draft 题目可删除，其余请退役' };
    this.questions.delete(id);
    this.audit.append(actor, 'question.delete', id, {}, this.clock.now().toISOString());
    return { ok: true, value: null };
  }

  importMany(items: unknown[], actor: string): ServiceResult<{ imported: number; ids: string[]; errors: { index: number; message: string }[] }> {
    if (!Array.isArray(items)) return { ok: false, status: 400, error: '请求体必须为题目数组' };
    const now = this.clock.now().toISOString();
    const ids: string[] = [];
    const errors: { index: number; message: string }[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const v = validateQuestionInput(items[i]);
      if (!v.ok) { errors.push({ index: i, message: v.error }); continue; }
      if (this.questions.get(v.value.id)) { errors.push({ index: i, message: `重复题目 ID: ${v.value.id}` }); continue; }
      const q: Question = { ...v.value, createdAt: now, updatedAt: now };
      this.questions.insert(q);
      ids.push(q.id);
    }
    this.audit.append(actor, 'question.import', 'batch', { imported: ids.length, errors: errors.length }, now);
    if (errors.length > 0 && ids.length === 0) {
      return { ok: false, status: 400, error: '导入失败', errors };
    }
    return { ok: true, value: { imported: ids.length, ids, errors } };
  }
}

/** Patch bodies from the admin UI use import-style snake_case; map them to Question keys. */
function normalizePatchKeys(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  const aliases: Record<string, string> = { must_know: 'mustKnow', time_limit_sec: 'timeLimitSec', source_url: 'sourceUrl' };
  for (const [snake, camel] of Object.entries(aliases)) {
    if (out[camel] === undefined && out[snake] !== undefined) out[camel] = out[snake];
  }
  return out;
}

const EDITABLE_FIELDS = ['type', 'dimension', 'difficulty', 'prompt', 'options', 'answer', 'explanation', 'source', 'sourceUrl', 'tags', 'mustKnow', 'items', 'rubric', 'timeLimitSec'];

/** Apply an editable-wide patch after normalizing snake_case aliases and validating source_url. */
function applyEditablePatch(q: Question, patch: Record<string, unknown>): { ok: true } | { ok: false; error: string } {
  const normalized = normalizePatchKeys(patch);
  if (normalized.sourceUrl !== undefined) {
    const src = normalizeSourceUrl(normalized.sourceUrl);
    if (!src.ok) return { ok: false, error: src.error };
    normalized.sourceUrl = src.value;
  }
  for (const key of EDITABLE_FIELDS) {
    if (normalized[key] !== undefined) (q as any)[key] = normalized[key];
  }
  return { ok: true };
}
