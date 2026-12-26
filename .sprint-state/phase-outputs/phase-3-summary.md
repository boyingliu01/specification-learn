# Phase 3/6 BUILD — Summary

- 实现：`learn-service` v1 后端 MVP（Node/TS/Fastify/better-sqlite3），分层 domain→storage→services→http。
- 文件：src/domain/{question,sm2,stats}.ts、src/storage/{db,repositories}.ts、src/services/{question,practice,stats,recheck}-service.ts、src/auth/auth.ts、src/http/idempotency.ts、src/app.ts、src/server.ts、scripts/yaml-to-json.mjs、test/*.ts、README.md。
- 验证：vitest 38 tests passed；tsc --noEmit 通过；eslint 通过；build 通过；覆盖率 92.5%。
- 关键契约：网关 HMAC（所有非公共路由 fail-closed；method+canonical target+ts+nonce+uid+role+body；±60s；nonce 去重）、角色矩阵、Idempotency-Key（强制、400/409/重放缓存）、SM-2 阶梯、must_know 优先不可跳过、每日同题 ≤3 次（第 4 次 429）、DELETE 级联+墓碑+审计假名化、统计 k≥3。
- 决定：每日上限 3 次、聚合 k=3、must_know 新题进入今日队列。
