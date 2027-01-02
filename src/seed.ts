import type { QuestionService } from './services/question-service.js';

/** Built-in seed questions (from docs/02-题库生产与样例.md examples; all imported as draft). */
export const SEED_QUESTIONS: Record<string, unknown>[] = [
  {
    id: 'java-0015-singleton',
    type: 'single',
    must_know: true,
    dimension: 'Java编码规范',
    difficulty: 2,
    prompt: '关于单例对象的线程安全，下列说法正确的是？',
    options: [
      'A: 单例对象只要在启动时创建，就不需要考虑线程安全',
      'B: 获取单例对象需要保证线程安全，单例中的方法也要保证线程安全',
      'C: 单例对象中的方法由调用方自行加锁即可，单例本身无需保证',
      'D: 只有工具类需要保证线程安全，单例工厂类不需要',
    ],
    answer: 'B',
    explanation: '《Java语言编码规范》JAVA-0015（强制）：获取单例对象需要保证线程安全，其中的方法也要保证线程安全；资源驱动类、工具类、单例工厂类都需要注意。该规范源自生产故障（单号 3786355）。',
    source: '《Java语言编码规范》JAVA-0015 §并发处理',
    tags: ['Java', '并发', '单例', '必考'],
  },
  {
    id: 'java-0023-timer',
    type: 'truefalse',
    must_know: true,
    dimension: 'Java编码规范',
    difficulty: 1,
    prompt: '可以使用 Timer 和 TimerTask 调度多个任务，因为单个任务异常不会影响其他任务。',
    options: ['正确', '错误'],
    answer: '错误',
    explanation: '《Java语言编码规范》JAVA-0023（强制）：禁止使用 Timer 和 TimerTask 调度多任务，避免因未捕获单个任务异常而导致所有任务终止。',
    source: '《Java语言编码规范》JAVA-0023 §并发处理',
    tags: ['Java', '并发', '定时任务', '必考'],
  },
  {
    id: 'java-0045-finally',
    type: 'single',
    must_know: true,
    dimension: 'Java编码规范',
    difficulty: 2,
    prompt: '关于资源对象（数据库连接、文件句柄）和流对象（InputStream/OutputStream 等）的关闭，符合规范的做法是？',
    options: [
      'A: 只需在正常流程结束时关闭，发生异常时由 GC 回收',
      'B: 在 finally 块中关闭资源，且关闭操作有异常也要做 try-catch',
      'C: 只要关闭流即可，数据库连接由连接池自动回收',
      'D: 资源对象不需要显式关闭，JVM 会自动释放',
    ],
    answer: 'B',
    explanation: '《Java语言编码规范》JAVA-0045（强制）：finally 块必须对资源对象、流对象进行关闭，有异常也要做 try-catch；否则可能导致资源泄漏，引发性能问题甚至系统故障。',
    source: '《Java语言编码规范》JAVA-0045 §异常处理',
    tags: ['Java', '异常处理', '资源关闭', '必考'],
  },
  {
    id: 'java-0054-httpclient',
    type: 'truefalse',
    must_know: true,
    dimension: 'Java编码规范',
    difficulty: 1,
    prompt: '使用 HttpClient 发起请求后，可以不关闭响应资源，连接会自动归还连接池。',
    options: ['正确', '错误'],
    answer: '错误',
    explanation: '《Java语言编码规范》JAVA-0054（强制）：使用 HttpClient 时必须显式关闭响应资源，确保连接归还至连接池。',
    source: '《Java语言编码规范》JAVA-0054 §资源管理',
    tags: ['Java', '资源管理', 'HttpClient', '必考'],
  },
  {
    id: 'java-0115-jdbc',
    type: 'single',
    must_know: true,
    dimension: 'Java编码规范',
    difficulty: 2,
    prompt: '查询数据库时，为避免一次性加载过大结果集导致 OOM，符合规范的做法是？',
    options: [
      'A: 不限制 JDBC 结果集大小，依赖 JVM 堆内存自动扩容',
      'B: 通过 SQL 的 LIMIT（MySQL）或 rownum（Oracle）子句，或数据访问框架能力限制返回行数',
      'C: 先把结果集全部加载到 List 再分页',
      'D: 只要不打印结果集就不会有内存问题',
    ],
    answer: 'B',
    explanation: '《Java语言编码规范》JAVA-0115（强制）：JDBC 结果集大小应当加以限制；默认 JDBC 不限制返回结果集大小，一次性加载超大数据集可能引发 OOM。',
    source: '《Java语言编码规范》JAVA-0115 §内存管理',
    tags: ['Java', '内存管理', 'JDBC', '必考'],
  },
  {
    id: 'java-0116-bigfile',
    type: 'single',
    must_know: true,
    dimension: 'Java编码规范',
    difficulty: 2,
    prompt: '处理大文件时，以下做法符合规范的是？',
    options: [
      'A: 直接把整个文件读入 List 或 String 一次性处理',
      'B: 预先检查文件大小，设置合理阈值，避免将过大文件一次性加载到内存',
      'C: 只要机器内存足够就可以一次性加载',
      'D: 文件读取无需关注内存占用',
    ],
    answer: 'B',
    explanation: '《Java语言编码规范》JAVA-0116（强制）：避免将过大的文件一次性加载到内存中，应预先检查文件大小并设置合理阈值。',
    source: '《Java语言编码规范》JAVA-0116 §内存管理',
    tags: ['Java', '内存管理', '大文件', '必考'],
  },
  {
    id: 'java-0117-sql',
    type: 'single',
    must_know: true,
    dimension: 'Java编码规范',
    difficulty: 2,
    prompt: '使用 MyBatis 等框架拼装 SQL 时，为避免大表扫描、慢 SQL 甚至 OOM，应重点确保什么？',
    options: [
      'A: 查询条件有效，避免条件拼装失效导致全表扫描',
      'B: 尽量不使用索引',
      'C: 每次查询都返回全部字段',
      'D: 关闭 SQL 日志即可',
    ],
    answer: 'A',
    explanation: '《Java语言编码规范》JAVA-0117（强制）：确保 SQL 拼装时查询条件有效性，避免大表扫描；查询条件处理不当可能导致全表扫描、慢 SQL 甚至内存溢出。',
    source: '《Java语言编码规范》JAVA-0117 §内存管理',
    tags: ['Java', '内存管理', 'SQL', '必考'],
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


/** Bulk seed: 60 general practice questions (docs/02 style), all draft and non-must-know. */
export function buildBulkSeed(): Record<string, unknown>[] {
  const dims = ['审批流程', '数据安全', '发布流程', '客户沟通', '运维值班', '代码评审'];
  const items: Record<string, unknown>[] = [];
  for (let i = 1; i <= 60; i += 1) {
    const dim = dims[(i - 1) % dims.length]!;
    const kind = i % 4;
    const mustKnow = false;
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
