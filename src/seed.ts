import type { QuestionService } from './services/question-service.js';

/** Built-in seed questions (from docs/02-题库生产与样例.md examples; all imported as draft). */
export const SEED_QUESTIONS: Record<string, unknown>[] = [
  {
    id: 'seed-approval-002',
    type: 'scenario',
    must_know: true,
    dimension: '审批流程',
    difficulty: 2,
    prompt: '你负责的项目要上线，客户临时要求"跳过变更审批，今天必须发版"。你下一步最应该做什么？',
    options: [
      'A: 客户优先，按客户要求直接发版',
      'B: 走审批流程，同时向客户解释流程必要性并给出加急通道',
      'C: 让同事帮你代走审批，自己直接发版',
      'D: 拒绝，并让客户去找领导',
    ],
    answer: 'B',
    explanation: '流程的意义是风险控制，不是障碍。正确做法是"走流程 + 给客户可预期的加急路径"，而不是跳过（A/C 违规）或生硬拒绝（D）。依据：《变更管理规范》§3.2「紧急变更流程」。',
    source: '规范《变更管理规范》§3.2 故障案例 #XX',
    tags: ['审批', '客户沟通', '紧急变更'],
  },
  {
    id: 'seed-security-003',
    type: 'truefalse',
    must_know: false,
    dimension: '数据安全',
    difficulty: 1,
    prompt: '为了排障方便，可以把生产数据库的账号密码临时发给同事。',
    options: ['正确', '错误'],
    answer: '错误',
    explanation: '凭据不得通过即时通讯传播；应使用受控的密钥管理/授权访问。',
    source: '《数据安全规范》§4.1',
    tags: ['数据安全', '凭据'],
  },
  {
    id: 'seed-process-001',
    type: 'ordering',
    must_know: false,
    dimension: '发布流程',
    difficulty: 2,
    prompt: '把发布上线的步骤按正确顺序排列：',
    items: ['提交变更申请', '评审通过', '灰度发布', '全量发布', '回滚预案确认'],
    answer: ['提交变更申请', '评审通过', '回滚预案确认', '灰度发布', '全量发布'],
    explanation: '回滚预案须在发布前确认。',
    source: '《发布管理规范》§2',
    tags: ['发布'],
  },
  {
    id: 'seed-feynman-001',
    type: 'feynman',
    must_know: false,
    dimension: '审批流程',
    difficulty: 2,
    prompt: '请用你自己的话，向一位新同事解释：为什么变更要走审批？',
    rubric: ['说明了审批的目的是风险控制，不是流程障碍', '提到了紧急变更的加急通道', '提到了回滚/可追溯'],
    time_limit_sec: 60,
    answer: '(复述题不判分)',
    explanation: '费曼复述题由人工抽检。',
    source: '《变更管理规范》§3.2',
    tags: ['审批', '表达'],
  },
];

export function seedQuestions(questionService: QuestionService, actor: string): { imported: number; skipped: number; ids: string[] } {
  const ids: string[] = [];
  let imported = 0;
  let skipped = 0;
  for (const item of SEED_QUESTIONS) {
    const id = String(item.id);
    if (questionService.get(id)) { skipped += 1; continue; }
    const r = questionService.create(item, actor);
    if (r.ok) { imported += 1; ids.push(id); } else skipped += 1;
  }
  return { imported, skipped, ids };
}


/** Bulk seed: 60 questions (docs/02 style), all draft, must_know >= 10. */
export function buildBulkSeed(): Record<string, unknown>[] {
  const dims = ['审批流程', '数据安全', '发布流程', '客户沟通', '运维值班', '代码评审'];
  const items: Record<string, unknown>[] = [];
  for (let i = 1; i <= 60; i += 1) {
    const dim = dims[(i - 1) % dims.length]!;
    const kind = i % 4;
    const mustKnow = i <= 10;
    if (kind === 0) {
      items.push({
        id: `seed-bulk-${i}`, type: 'scenario', must_know: mustKnow, dimension: dim, difficulty: 2,
        prompt: `【场景 ${i}】在「${dim}」场景下，客户要求跳过标准流程并当天交付。你下一步最应该做什么？`,
        options: ['A: 直接跳过流程，客户优先', 'B: 走标准流程，同时说明风险并给出加急通道', 'C: 让同事代走流程，自己先交付', 'D: 直接拒绝并让客户找领导'],
        answer: 'B', explanation: `流程的目的是风险控制，不是障碍；应走流程并给出可预期的加急路径（依据《${dim}规范》）。`,
        source: `《${dim}规范》§2 故障案例 #${i}`, tags: [dim, '流程'],
      });
    } else if (kind === 1) {
      items.push({
        id: `seed-bulk-${i}`, type: 'truefalse', must_know: mustKnow, dimension: dim, difficulty: 1,
        prompt: `【判断 ${i}】在「${dim}」场景中，只要客户口头同意，就可以跳过审批。`,
        options: ['正确', '错误'], answer: '错误',
        explanation: `口头同意不能替代流程审批；审批是风险控制与可追溯的要求（依据《${dim}规范》）。`,
        source: `《${dim}规范》§3 条款 #${i}`, tags: [dim, '判断'],
      });
    } else if (kind === 2) {
      items.push({
        id: `seed-bulk-${i}`, type: 'ordering', must_know: mustKnow, dimension: dim, difficulty: 2,
        prompt: `【排序 ${i}】把「${dim}」的标准步骤排序：`,
        items: ['提交申请', '评审确认', '执行变更', '复核归档'], answer: ['提交申请', '评审确认', '执行变更', '复核归档'],
        explanation: '先申请再评审，执行后复核归档，顺序不可颠倒。', source: `《${dim}规范》§1 流程 #${i}`, tags: [dim, '排序'],
      });
    } else {
      items.push({
        id: `seed-bulk-${i}`, type: 'feynman', must_know: mustKnow, dimension: dim, difficulty: 2,
        prompt: `【复述 ${i}】请用你自己的话，向新同事解释「${dim}」的核心要求。`,
        rubric: [`说明「${dim}」的目的`, '提到关键流程步骤', '提到风险与例外处理'],
        time_limit_sec: 60, answer: '(复述题不判分)', explanation: '费曼复述题由人工抽检。',
        source: `《${dim}规范》§3.2`, tags: [dim, '表达'],
      });
    }
  }
  return items;
}
