import type { AppConfig } from '../config.js';

export interface AssistResult {
  coversPoints: string[];
  missing: string[];
  isOwnWords: boolean;
  note: string;
  mode: 'heuristic' | 'llm';
}

export interface FeynmanReviewer {
  check(text: string, rubric: string[]): Promise<AssistResult>;
}

/** 默认：纯函数启发式（不调用外部服务，可测试）。 */
export class HeuristicReviewer implements FeynmanReviewer {
  async check(text: string, rubric: string[]): Promise<AssistResult> {
    const t = text.toLowerCase();
    const covers: string[] = [];
    const missing: string[] = [];
    for (const point of rubric) {
      const keywords = extractKeywords(point);
      if (keywords.length > 0 && keywords.some((k) => t.includes(k.toLowerCase()))) covers.push(point);
      else missing.push(point);
    }
    const sentences = text.split(/[。！？.!?\n]+/).map((s) => s.trim()).filter(Boolean);
    const avgLen = sentences.length ? text.length / sentences.length : text.length;
    const isOwnWords = sentences.length >= 2 && avgLen >= 6 && !/^(我|嗯|那个|然后)/.test(text);
    const note = covers.length === 0
      ? '未覆盖要点关键词，建议补充解释。'
      : missing.length === 0
        ? '覆盖了全部要点。'
        : `覆盖 ${covers.length}/${rubric.length} 个要点，还缺 ${missing.length} 个。`;
    return { coversPoints: covers, missing, isOwnWords, note, mode: 'heuristic' };
  }
}

function extractKeywords(point: string): string[] {
  // 去掉常见虚词后的 2+ 字词段
  const cleaned = point.replace(/[的了和与及是在为对把被将把由以对中于]/g, ' ');
  return cleaned.split(/[\s，。、；：,.!?（）()]+/).filter((w) => w.length >= 2);
}

/** 可选：调用外部 LLM（仅当配置 LLM_ENDPOINT 且为 https）；失败回退 Heuristic。 */
export class LlmReviewer implements FeynmanReviewer {
  constructor(private readonly config: AppConfig, private readonly fallback: FeynmanReviewer) {}

  async check(text: string, rubric: string[]): Promise<AssistResult> {
    const endpoint = this.config.llmEndpoint;
    if (!endpoint || !endpoint.startsWith('https://')) return this.fallback.check(text, rubric);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await this.config.llmFetch?.(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, rubric }), // 只发 answer_text + 要点关键词，不发身份
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res || !res.ok) return this.fallback.check(text, rubric);
      const json = (await res.json().catch(() => ({}))) as Partial<AssistResult>;
      return {
        coversPoints: Array.isArray(json.coversPoints) ? json.coversPoints.map(String).slice(0, 10) : [],
        missing: Array.isArray(json.missing) ? json.missing.map(String).slice(0, 10) : [],
        isOwnWords: Boolean(json.isOwnWords),
        note: typeof json.note === 'string' ? json.note.slice(0, 500) : '',
        mode: 'llm',
      };
    } catch {
      return this.fallback.check(text, rubric);
    }
  }
}

export function sanitizeAssist(raw: Partial<AssistResult>): AssistResult {
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((s) => s.length <= 100).slice(0, 10) : []);
  return {
    coversPoints: arr(raw.coversPoints),
    missing: arr(raw.missing),
    isOwnWords: Boolean(raw.isOwnWords),
    note: typeof raw.note === 'string' ? raw.note.slice(0, 500) : '',
    mode: raw.mode === 'llm' ? 'llm' : 'heuristic',
  };
}
