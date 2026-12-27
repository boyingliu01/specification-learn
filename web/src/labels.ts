/** Chinese labels for enums (pure). */
export const REASON_LABELS: Record<string, string> = {
  ambiguous: '表述有歧义',
  wrong_answer: '答案有误',
  outdated: '内容过时',
  typo: '错别字',
  other: '其他',
};

export const TYPE_LABELS: Record<string, string> = {
  single: '单选',
  multi: '多选',
  truefalse: '判断',
  scenario: '情景',
  ordering: '排序',
  feynman: '复述',
};

export function reasonLabel(reason: string): string {
  return REASON_LABELS[reason] ?? reason;
}

export function typeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

export function difficultyLabel(d: number): string {
  return { 1: '简单', 2: '中等', 3: '困难' }[d] ?? `难度${d}`;
}

export function drawStatusLabel(status: string): string {
  return { pending: '待作答', completed: '已通过', failed: '未通过', invalid: '已失效' }[status] ?? status;
}
