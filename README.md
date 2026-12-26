# 规范学习助手（Specification Learn）

> 把"每年考一次"换成"每天 1 分钟 + 偶尔被抽到一次"。

本仓库包含方案文档与 `learn-service` 后端（v1 后端 MVP）。

## 文档
- [docs/01-项目方案.md](docs/01-项目方案.md) — 方案总览
- [docs/02-题库生产与样例.md](docs/02-题库生产与样例.md) — 题库生产指南
- [CONTEXT.md](CONTEXT.md) — 领域词汇与范围
- [docs/adr/0001-backend-node-fastify-sqlite.md](docs/adr/0001-backend-node-fastify-sqlite.md) — 技术选型记录
- [docs/plans/2026-12-26-learn-service-mvp-design.md](docs/plans/2026-12-26-learn-service-mvp-design.md) — MVP 设计文档

## 开发

```bash
npm install
npm run dev        # tsx src/server.ts
npm test           # vitest
npm run coverage   # vitest --coverage
npm run lint
npm run typecheck
npm run build
```

环境变量：`DB_PATH`（默认 `./learn.db`）、`HOST`、`PORT`、`GATEWAY_SECRET`（生产必填）、`GATEWAY_SECRET_PREV`、`RETENTION_DAYS`。

## 认证（网关信任边界）
- 网关校验钉钉身份后注入 `x-user-id` / `x-role`（learner/editor/admin），并剥离入站同名头。
- `x-gateway-sig: v1.<ts>.<nonce>.<hmac>`，HMAC-SHA256 覆盖 method / 完整 request target / ts / nonce / user-id / role / body。
- 服务仅监听内网/回环；未配置 `GATEWAY_SECRET` 时为开发模式。

## 主要 API
- `POST /api/questions`（admin/editor）、`GET/PATCH/DELETE /api/questions/:id`、`POST /api/questions/import`
- `GET /api/practice/today`、`POST /api/practice/attempts`（需 `Idempotency-Key`）
- `GET /api/users/:user_id/progress|wrong-questions|memory`、`DELETE /api/users/:user_id/data`
- `GET /api/stats/overview|dimensions|must-know|hardest`（admin）
- `POST /api/recheck`、`GET /api/recheck/:id`（admin）
