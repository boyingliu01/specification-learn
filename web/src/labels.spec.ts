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
  it('maps difficulty labels', async () => {
    const { difficultyLabel } = await import('./labels.js');
    expect(difficultyLabel(1)).toBe('简单');
    expect(difficultyLabel(3)).toBe('困难');
    expect(difficultyLabel(9)).toBe('难度9');
  });
  it('maps draw status', () => {
    expect(drawStatusLabel('completed')).toBe('已通过');
    expect(drawStatusLabel('failed')).toBe('未通过');
  });
});

describe('v9 routes', () => {
  it('parses feynman and admin-maintenance routes', async () => {
    const { parseHash, routeToPage } = await import('./router.js');
    expect(parseHash('#/feynman').name).toBe('feynman');
    expect(parseHash('#/admin/maintenance').name).toBe('admin-maintenance');
    expect(routeToPage({ name: 'feynman', params: {} })).toBe('Feynman');
    expect(routeToPage({ name: 'admin-maintenance', params: {} })).toBe('AdminMaintenance');
  });
});

describe('v11 labels/helpers', () => {
  it('search query builder is pure and encodes', async () => {
    // inline logic check equivalent of AdminQuestions filter building
    const build = (o: { q?: string; type?: string; difficulty?: string }) => {
      const p: string[] = [];
      if (o.q) p.push(`q=${encodeURIComponent(o.q)}`);
      if (o.type) p.push(`type=${encodeURIComponent(o.type)}`);
      if (o.difficulty) p.push(`difficulty=${encodeURIComponent(o.difficulty)}`);
      return p.length ? '?' + p.join('&') : '';
    };
    expect(build({ q: '安全 编码' })).toBe('?q=' + encodeURIComponent('安全 编码'));
    expect(build({ type: 'single', difficulty: '2' })).toBe('?type=single&difficulty=2');
    expect(build({})).toBe('');
  });
});
