# Phase 4/6 VERIFY — Review Report

## 结果
- `vitest run`: 5 files, 38 tests passed
- `tsc --noEmit`: 通过（无输出）
- `npm run lint`: 通过
- `npm run build`: 通过（dist/server.js 启动 + /api/health 200）
- 覆盖率：statements 92.5%（domain 93%、services 95%、storage 94%）

## 代码走查（delphi-review --mode code-walkthrough）
- R1：专家 A 给出 Critical A1（只对 admin 要求签名 → editor 可伪造头）及 Major A2–A6
- 修复：所有非公共路由强制签名；DELETE 清幂等键；canonicalTarget 规范化 query；+3 授权矩阵测试；+未匹配路由 fail-closed
- R2/R3：专家工具预算耗尽（INVALID_NO_VERDICT/ERROR），无法给有效 verdict → 按 SKIP 记录（DR-003）；专家 B APPROVED

## 测试对齐（specification.yaml → test/*.ts）
| AC | 测试 | 状态 |
|---|---|---|
| AC-001 | test/questions.test.ts CRUD + 状态机 + published 编辑 409 | PASS |
| AC-002 | test/questions.test.ts import 白名单/仅 draft/≤200 | PASS |
| AC-003 | test/practice.test.ts today 剥离 answer/explanation、attempts 返回解析 | PASS |
| AC-004 | test/domain.test.ts SM-2 阶梯/答错/易度 clamp/streak>6 | PASS |
| AC-005 | test/stats.test.ts 跨用户 404、progress/wrong-questions/memory | PASS |
| AC-006 | test/stats.test.ts overview/dimensions/must-know/hardest（k≥3） | PASS |
| AC-007 | test/auth.test.ts 401/403/签名/重放/编辑；test/questions + stats 审计 | PASS |
| AC-008 | test/practice.test.ts Idempotency-Key 400/409/重放；429；队列外 403 | PASS |
| AC-009 | test/stats.test.ts recheck admin-only + published 校验 | PASS |

## DoD
1. 需求可追溯：测试文件头注释与 AC 编号对应（spec 中 9 个 AC 均有测试命中）
2. 测试先行：先写 domain/practice/auth 测试再修实现（domain 13 例先 RED 后 GREEN）
3. 测试真的能失败：修复过程中观察到 6 个 RED（grade 集合比较、SM-2 阶梯、hardest 样本、queue 排序、published 编辑、每日限次）
4. 验证命令已运行：`npm run typecheck && npm run lint && npm test && npm run build` 记录如上
5. 门禁未降级：未使用 --no-verify（本地 hook 未安装，构建后由 Phase 5 处理）
6. 镜像同步：不适用（非 xp-gate 仓库）

## 浏览器验证
- SKIP（无前端页面，REST API 项目；用 fastify.inject 集成测试代替）
