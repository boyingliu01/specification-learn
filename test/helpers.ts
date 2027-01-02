import { buildApp } from '../src/app.js';
import { fixedClock } from '../src/config.js';
import { createSignedHeaders, type Role } from '../src/auth/auth.js';

export const SECRET = 'test-secret';

export interface TestCtx {
  app: ReturnType<typeof buildApp>['app'];
  db: ReturnType<typeof buildApp>['db'];
  notifier: ReturnType<typeof buildApp>['notifier'];
  scheduler: ReturnType<typeof buildApp>['scheduler'];
  chat: ReturnType<typeof buildApp>['chat'];
  clock: ReturnType<typeof fixedClock>;
  headers: (user: string, role: Role, method: string, target: string, body?: unknown) => Record<string, string>;
  close: () => Promise<void>;
}

export function setupTestApp(startIso = '2026-12-26T00:00:00.000Z'): TestCtx {
  const clock = fixedClock(startIso);
  const { app, db, notifier, scheduler, chat } = buildApp({
    config: {
      clock, dbPath: ':memory:', gatewaySecret: SECRET,
      auditSalt: 'test-audit-salt', tombstoneSalt: 'test-tombstone-salt',
      timezone: 'Asia/Shanghai', random: () => 0,
      bootstrapUsers: { admin: 'admin', editor: 'editor' },
    },
  });
  const headers = (user: string, role: Role, method: string, target: string, body?: unknown) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const canonical = target.includes('?')
      ? (() => {
          const idx = target.indexOf('?');
          const params = new URLSearchParams(target.slice(idx + 1));
          const sorted = [...params.entries()].sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
          const qs = new URLSearchParams(sorted).toString();
          return qs ? `${target.slice(0, idx)}?${qs}` : target.slice(0, idx);
        })()
      : target;
    return createSignedHeaders({ secret: SECRET, userId: user, role, method, target: canonical, body: raw, ts: clock.now().getTime() });
  };
  return {
    app, db, notifier, scheduler, chat, clock, headers,
    close: async () => { await app.close(); db.close(); },
  };
}

export async function inject(ctx: TestCtx, opts: { method: string; url: string; user: string; role: Role; body?: unknown; headers?: Record<string, string> }) {
  const authHeaders = ctx.headers(opts.user, opts.role, opts.method, opts.url, opts.body);
  return ctx.app.inject({
    method: opts.method,
    url: opts.url,
    headers: { ...authHeaders, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...opts.headers },
    payload: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

export function questionFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'q-001', type: 'single', dimension: '审批流程', difficulty: 2,
    prompt: '客户要求跳过审批，你怎么办？',
    options: ['A. 直接跳过', 'B. 走审批并说明', 'C. 让同事代走'], answer: 'B',
    explanation: '流程是风险控制', source: '《变更管理规范》§3.2 故障案例 #01',
    tags: ['审批'], must_know: true,
    ...overrides,
  };
}

export async function seedPublished(ctx: TestCtx, overrides: Record<string, unknown> = {}) {
  const q = questionFixture(overrides);
  const create = await inject(ctx, { method: 'POST', url: '/api/questions', user: 'admin', role: 'admin', body: q });
  if (create.statusCode !== 201) throw new Error(`create failed ${create.statusCode} ${create.body}`);
  const pub = await inject(ctx, { method: 'PATCH', url: `/api/questions/${q.id}`, user: 'admin', role: 'admin', body: { status: 'published' } });
  if (pub.statusCode !== 200) throw new Error(`publish failed ${pub.statusCode} ${pub.body}`);
  return q;
}
