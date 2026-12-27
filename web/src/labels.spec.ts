import { describe, expect, it } from 'vitest';
import { drawStatusLabel, reasonLabel, typeLabel, REASON_LABELS } from './labels.js';

describe('labels', () => {
  it('maps reasons to Chinese', () => {
    expect(reasonLabel('ambiguous')).toBe('表述有歧义');
    expect(reasonLabel('wrong_answer')).toBe('答案有误');
    expect(Object.keys(REASON_LABELS)).toContain('typo');
  });
  it('maps types to Chinese', () => {
    expect(typeLabel('single')).toBe('单选');
    expect(typeLabel('scenario')).toBe('情景');
    expect(typeLabel('unknown')).toBe('unknown');
  });
  it('maps draw status', () => {
    expect(drawStatusLabel('completed')).toBe('已通过');
    expect(drawStatusLabel('failed')).toBe('未通过');
  });
});
