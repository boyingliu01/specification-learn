# Phase 4/6 VERIFY — Review Report (v7)

## 结果
- 后端 `vitest run`: 17 files, 138 tests passed
- web `vitest run`: 1 file, 10 tests passed
- `tsc --noEmit` / `eslint` / `npm run build` / `npm run build:web`: 通过（vite build 生成 dist/index.html + assets）

## 代码走查（delphi-review --mode code-walkthrough）
- 专家 A/B APPROVED；专家 C Critical S1：无 GATEWAY_SECRET 时非公开路由仍信任客户端 x-user-id/x-role 头 → 任何人伪造 admin → 已修（preHandler 在无 secret 时所有非 public 路由 401 fail-closed + 回归测试）
- Major（证据缺失）：S2 admin 端点越权回归（已有 v1-v6 测试覆盖 403/401，部分在其它 test 文件）；S3 CSP 具体值断言（CSP 含 script-src 'self'，无 inline script；Vue 文本插值默认转义，无 v-html）；S4 Recheck 页逐题 GET /api/questions/:id 仅 admin/editor 可读（learner 403）→ 页面走不通，记入 BACKLOG（后续为抽考提供 learner 题面端点 /api/recheck/:id/questions）
- Minor S5 decodeURIComponent 已 try/catch → 404

## 测试对齐（specification.yaml → test/*.ts / web/src/*.spec.ts）
| AC | 测试 | 状态 |
|---|---|---|
| AC-701 | web `npx vite build` 成功；router.spec 9 路由 | PASS |
| AC-702 | web logic.spec.ts（401 清 identity、headers、csv text、idempotency key） | PASS |
| AC-703 | test/static.test.ts（GET / 200+CSP+no-cache；assets 200+nosniff；穿越/隐藏/目录 404；POST 405；missing staticDir 404） | PASS |
| AC-704 | test/static.test.ts（dashboard 200 字段、learner 403、匿名 401） | PASS |
| AC-705 | server.ts fail-fast（代码）+ test/static.test.ts fail-closed 401 测试 | PASS |
| AC-706 | 138+10 tests；tsc/eslint/build 通过 | PASS |

## DoD
1. 需求可追溯：spec 6 REQ / 6 AC 对测试
2. 测试先行：先写 static/ web logic 测试，过程中出现 RED（POST / 401 应为 405、403 消息）并修复
3. 测试真的能失败：观察到 RED（static 405、api 403 message）并修复
4. 验证命令已运行：138 backend + 10 web tests、tsc、eslint、build、build:web 通过
5. 门禁未降级：未用 --no-verify；未新增基线

## 浏览器验证
- SKIP（无浏览器工具；SPA 构建产物用 vite build 验证，静态托管用 fastify.inject 验证）
