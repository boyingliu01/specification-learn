# 规范学习助手（Specification Learn）

> 把"每年考一次"换成"每天 1 分钟 + 偶尔被抽到一次"：学习闭环 + 记忆系统 + 轻量验证。

Node/TypeScript + Fastify + SQLite 的后端服务，加 Vue 3 + Vite 的 Web SPA（学习页 + 管理后台）。

## 功能概览（当前 v11）

- **学习闭环**：每日一练、SM-2 记忆队列与到期复习、薄弱维度推荐练习、错题本、连续打卡、学习会话
- **抽考（recheck）**：月度抽签、抽考作答、提交判分、逐题结果快照（`recheck_grades`）、抽考月度统计
- **费曼复述**：提交、assist 要点（启发式/LLM）、抽检队列、我的提交列表
- **题库**：审核/发布/退役状态机、题目修订（`question_revision` 血缘 `root_id/parent_id`、`revise` 复制新版本、`publish-revision` 事务发布并退役旧版）、搜索与筛选、CSV/JSON 导入、种子数据
- **反馈**：学员对题反馈、复审队列、处置（退役/忽略 + 备注）、反馈列表
- **统计与报告**：概览、维度掌握度、必考、最难题、遗忘曲线、薄弱点、难度分布、抽考月度、个人/组织月度报告 + CSV 导出（全部有隐私/最小样本口径）
- **通知与调度**：每日一题、到期提醒、周报（订阅 + 上一 ISO 周窗口，本地时区边界、同周幂等）、钉钉 notifier、调度租约（daily/due/recheck/cleanup/weekly）
- **用户与治理**：用户注册/角色/禁用启用/合并、账号注销与恢复（墓碑 + union_id 历史）、审计查询/导出、维护清理（默认 `dry_run=true`、审计保留期独立、`question_revision` 永久保留）
- **安全**：网关 HMAC 验签（fail-closed，未配置 `GATEWAY_SECRET` 时非公共路由 401）、角色 + `selfOrAdmin`、静态托管防路径穿越/符号链接、CSP + nosniff + 缓存策略、生产启动强制校验密钥
- **Web SPA**：`#/practice` `#/learn` `#/feynman` `#/recheck/:id`、`#/admin`（首页/题库/反馈/统计/审计/维护）；`#/login` 仅开发构建

## 目录结构

```
src/               后端（Fastify 路由 app.ts、services/、domain/、storage/、scheduler/、notifier/、auth/、http/）
web/               前端 SPA（Vue 3 + Vite + TS，手写 hash 路由，无 UI/路由库）
test/              后端 vitest 测试
scripts/           种子数据、YAML 转换、CCN 基线工具（scripts/ccn-report.cjs）
docs/              方案、题库指南、ADR、各版本设计文档
.github/workflows/ CI（后端 + 前端）
```

## 开发

前置：Node 24+（本机验证 v24.22.3）、Python（`lizard` 用于复杂度门禁）。

```bash
npm install
npm run dev             # tsx src/server.ts（热启动）
npm test                # 后端测试（171 tests）
npm run test:web        # web 逻辑测试（16 tests，需先 cd web && npm install）
npm run coverage        # 后端覆盖率（带阈值：statements/lines 85%、branches 70%、functions 80%，src/ 范围）
npm run typecheck       # 后端 tsc
npm run typecheck:web   # web tsc（含 .vue 模块声明）
npm run lint            # eslint
npm run build           # 后端编译到 dist/
npm run build:web       # vite build → web/dist
npm run verify          # typecheck + typecheck:web + lint + coverage + test:web + build + build:web
```

Web 单独开发：`cd web && npm install && npm run dev`（vite dev server；生产由后端静态托管 `web/dist`）。

## 环境变量

| 变量 | 说明 |
|---|---|
| `DB_PATH` | SQLite 文件路径（默认 `./learn.db`） |
| `HOST` / `PORT` | 监听地址/端口；生产建议绑定回环/内网，由网关反代 |
| `APP_TIMEZONE` | 业务时区（默认 `Asia/Shanghai`），日界/周界/调度使用 |
| `GATEWAY_SECRET` | 网关 HMAC 验签密钥；`NODE_ENV=production` 缺失时启动失败；未配置时非公共路由 401 |
| `AUDIT_SALT` / `TOMBSTONE_SALT` | 审计/墓碑哈希盐；生产启动强制存在（测试用 `ALLOW_INSECURE_SALT=1` 或注入配置） |
| `BOOTSTRAP_USERS` | 初始用户 `uid:role,uid:role`（role ∈ learner/editor/admin） |
| `WEB_DIR` | 静态托管目录（默认 `./web/dist`，不存在则不注册静态路由） |
| `MAINTENANCE_RETENTION_DAYS` | 业务数据保留天数（默认 365，允许 90..3650，越界启动失败） |
| `AUDIT_RETENTION_DAYS` | 审计日志保留天数（默认 180，允许 180..3650，越界启动失败） |
| `PUSH_TIME` | 每日推送时间（默认 `09:00`） |
| `RETENTION_DAYS` | 旧版保留期配置（兼容保留，默认 365） |
| `DINGTALK_WEBHOOK` | 钉钉群机器人 webhook（可无；无则 LogNotifier） |
| `DINGTALK_OAUTH_ENABLED` | 钉钉 OAuth mock 回调开关（`1` 启用） |
| `LLM_ENDPOINT` | 费曼 assist 的 LLM 端点（可无，回退启发式） |

## 认证（网关信任边界）

- 网关校验钉钉身份后注入 `x-user-id` / `x-role`（learner/editor/admin），并**剥离**入站同名头。
- `x-gateway-sig: v1.<ts>.<nonce>.<hmac>`，HMAC-SHA256 覆盖 method / 完整 request target / ts / nonce / user-id / role / body。
- 静态托管仅 `GET /`、`GET /assets/*` 公开；`/api/health` 公开。

## 文档

- [docs/01-项目方案.md](docs/01-项目方案.md) — 方案总览
- [docs/02-题库生产与样例.md](docs/02-题库生产与样例.md) — 题库生产指南
- [CONTEXT.md](CONTEXT.md) — 领域词汇与设计原则
- 架构决策（ADR）：
  - [docs/adr/0001-backend-node-fastify-sqlite.md](docs/adr/0001-backend-node-fastify-sqlite.md)
  - [docs/adr/0002-v2-push-scheduler-and-privacy.md](docs/adr/0002-v2-push-scheduler-and-privacy.md)
  - [docs/adr/0003-v3-reports-and-privacy-contract.md](docs/adr/0003-v3-reports-and-privacy-contract.md)
- 设计文档（`docs/plans/`）：
  - [2026-12-26-learn-service-mvp-design.md](docs/plans/2026-12-26-learn-service-mvp-design.md)（v1）
  - [2026-12-26-learn-service-v2-design.md](docs/plans/2026-12-26-learn-service-v2-design.md)
  - [2026-12-26-learn-service-v3-design.md](docs/plans/2026-12-26-learn-service-v3-design.md)
  - [2026-12-26-learn-service-v4-design.md](docs/plans/2026-12-26-learn-service-v4-design.md)
  - [2026-12-27-learn-service-v5-design.md](docs/plans/2026-12-27-learn-service-v5-design.md)
  - [2026-12-27-learn-service-v6-design.md](docs/plans/2026-12-27-learn-service-v6-design.md)
  - [2026-12-27-learn-service-v7-design.md](docs/plans/2026-12-27-learn-service-v7-design.md)
  - [2026-12-27-learn-service-v8-design.md](docs/plans/2026-12-27-learn-service-v8-design.md)
  - [2026-12-27-learn-service-v9-design.md](docs/plans/2026-12-27-learn-service-v9-design.md)
  - [2026-12-28-learn-service-v10-design.md](docs/plans/2026-12-28-learn-service-v10-design.md)
  - [2026-12-28-learn-service-v11-design.md](docs/plans/2026-12-28-learn-service-v11-design.md)
- [CHANGELOG.md](CHANGELOG.md)

## 质量与门禁

- 本地 xp-gate 全局 hooks（pre-commit/pre-push）在提交时运行质量门禁；CCN 基线在 `.ccn-baseline.json`，验证脚本在 `scripts/ccn-report.cjs`（从 xp-gate 同步的 vendored 工具，`--write-baseline` 刷新，`--check` 校验）。
- 已通过配置：`npm run verify` 全绿；覆盖阈值见上；CI 在 `.github/workflows/ci.yml` 中分别跑后端与前端。
- 架构层边界目前通过评审 + `.architecture-skip` 说明（无外置 archlint 配置）。

## 已知限制 / 路线

- 无真实浏览器 e2e（`web/playwright.config.ts` + `web/e2e/smoke.spec.ts` 已备，未接入 CI）；钉钉 OAuth 目前为 mock 回调；月报调度（`monthly`）暂不投递；真实种子题库内容待替换占位题。
