# 规范学习助手（Specification Learn）

[![CI](https://github.com/boyingliu01/specification-learn/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/boyingliu01/specification-learn/actions/workflows/ci.yml)

> 把"每年考一次"换成"每天 1 分钟 + 偶尔被抽到一次"：学习闭环 + 记忆系统 + 轻量验证。

Node/TypeScript + Fastify + SQLite 后端，Vue 3 + Vite 的 Web SPA（学习页 + 管理后台），支持钉钉 OAuth 登录、内置定时调度、Docker 部署与数据库备份。

## 功能概览（v0.12）

- **答题体验**：答题前展示题目关联的规范/条款（`source`）及可点击的 `source_url` 规范链接；支持单选、多选、判断、情景、排序（上移/下移调整顺序）等题型
- **登录与身份**：内嵌钉钉 OAuth 登录（`/auth/login` → `/auth/callback`，HMAC 签名的 `sl_session` cookie + `GET /api/me`），或外部网关注入签名头；生产禁用开发登录；首个管理员可用 `BOOTSTRAP_USERS` 或 `scripts/set-role.mjs` 引导
- **学习闭环**：每日一练、SM-2 记忆队列与到期复习、薄弱维度推荐练习（可直接作答）、错题本、连续打卡、学习会话、提醒时间/开关偏好、周报订阅
- **抽考（recheck）**：月度抽签、我的抽考列表、作答判分、逐题结果快照（`recheck_grades`）、抽考月度统计
- **费曼复述**：提交、assist 要点（启发式/LLM）、抽检队列、我的提交列表
- **题库**：审核/发布/退役状态机、修订（`question_revision` 血缘、`revise` 复制新版本、`publish-revision` 事务发布并退役旧版）、搜索筛选、后台新建/编辑/JSON 批量导入/修订、种子数据、YAML→JSON 工具
- **反馈**：学员对题反馈、复审队列、处置、反馈列表
- **统计与报告**：概览、维度、必考、最难题、遗忘曲线、薄弱点、难度分布、抽考月度、个人/组织月度报告 + CSV 导出（隐私/最小样本口径保护）
- **通知与调度**：每日一题、到期提醒、周报（上一 ISO 周、本地时区边界、同周幂等）、钉钉 notifier；**进程内调度循环**（生产默认 60s，无需外部 cron）+ 后台维护页手动触发与运行记录
- **钉钉会话学习**：设置 `DINGTALK_STREAM_ENABLED=1` 后打开钉钉 Stream 入站（专用机器人），可直接在 1:1 会话里回复答案完成每日一练/抽考，支持「今日一练」「下一题」「抽考」「出处」「我的进度」「帮助」等命令；内置种子题为 Java 编码规范必考题（JAVA-0015/0023/0045/0054/0115/0116/0117）
- **用户与治理**：后台用户管理（注册/角色/禁用启用/合并/注销数据）、账号注销与恢复（墓碑 + union_id 历史）、审计查询/导出、维护清理（默认 dry-run、审计保留期独立、修订永久保留）
- **安全**：会话 cookie（HttpOnly/SameSite/Secure）与网关 HMAC 双通道、角色 + `selfOrAdmin`、静态托管防穿越/符号链接、CSP + nosniff、生产启动强制校验密钥、fail-closed 认证
- **Web SPA**：`#/practice` `#/learn` `#/feynman` `#/recheck/:id` `#/login` + 管理后台 `#/admin`（题库/用户/反馈/统计/审计/维护）
- **工程**：212 后端测试、19 web 测试、Playwright 浏览器 e2e（6 条，`npm run e2e`）、覆盖率阈值、Docker/Compose、备份/恢复脚本、OpenAPI 文档（`docs/openapi.yaml`）、Prometheus 指标（`/api/metrics`）、CI workflow

## 目录结构

```
src/                后端（app.ts 路由、services/、domain/、storage/、scheduler/、notifier/、auth/、http/）
web/                前端 SPA（Vue 3 + Vite + TS，手写 hash 路由）+ Playwright e2e
test/               后端 vitest 测试
scripts/            种子数据、YAML→JSON、set-role、备份/恢复、CCN 基线工具
docs/               题库/部署指南与 ADR
.github/workflows/  CI（后端 + 前端 + e2e）
```

## 快速开始（本地开发）

前置：Node 24+、（可选复杂度门禁）`lizard`、Python。

```bash
npm install
cd web && npm install && cd ..
npm run dev               # tsx src/server.ts；或先 npm run build && npm run start
npm run build:web         # vite build → web/dist（后端会静态托管）

npm test                  # 后端测试
npm run test:web          # web 逻辑测试
npm run coverage          # 后端覆盖率（src/：statements/lines 85%、branches 70%、functions 80%）
npm run typecheck && npm run typecheck:web && npm run lint
npm run verify            # typecheck + typecheck:web + lint + coverage + test:web + build + build:web
npm run e2e               # Playwright 浏览器测试（需要 web 端已安装 @playwright/test 与 chromium；见 web/e2e/README.md）
```

### 本地登录

- **钉钉 OAuth**：设置 `DINGTALK_CLIENT_ID` / `DINGTALK_CLIENT_SECRET` / `DINGTALK_REDIRECT_URI`；打开 `/auth/login`。
- **开发/演示登录**（非 production 且 `AUTH_DEV_LOGIN=1`）：登录页会出现"开发/演示登录"，或直接访问 `/auth/dev-login?user=admin`；角色由 `BOOTSTRAP_USERS` 或用户管理决定。
- 没有 `GATEWAY_SECRET` 时，非公共接口需要有效会话 cookie；仅 `GET /api/health`、`/auth/*` 与静态资源公开。

## 环境变量（常用）

完整示例见 [.env.example](.env.example)，部署细节见 [docs/03-部署与运维.md](docs/03-部署与运维.md)。

| 变量 | 说明 |
|---|---|
| `DB_PATH` / `WEB_DIR` | SQLite 路径 / SPA 构建目录（默认 `./learn.db`、`./web/dist`） |
| `HOST` / `PORT` | 监听地址端口（默认 `127.0.0.1:3000`） |
| `APP_TIMEZONE` | 业务时区（默认 `Asia/Shanghai`） |
| `GATEWAY_SECRET` | 网关 HMAC / 会话密钥回退；生产必填 |
| `AUTH_SESSION_SECRET` | 会话 cookie HMAC 密钥（未设回退 `GATEWAY_SECRET`） |
| `AUTH_COOKIE_SECURE` | 生产默认 1；纯 HTTP 本地试点可设 0 |
| `AUTH_DEV_LOGIN` | `1` 时（且非 production）启用开发登录 |
| `DINGTALK_CLIENT_ID` / `DINGTALK_CLIENT_SECRET` / `DINGTALK_REDIRECT_URI` | 钉钉 OAuth 登录配置 |
| `DINGTALK_OAUTH_AUTHORIZE_URL` / `TOKEN_URL` / `USERINFO_URL` / `SCOPE` | 可选端点覆盖（默认钉钉生产端点） |
| `BOOTSTRAP_USERS` | `unionId:admin,...` 首次引导管理员/编辑 |
| `AUDIT_SALT` / `TOMBSTONE_SALT` | 生产必填；测试可用 `ALLOW_INSECURE_SALT=1` |
| `SCHEDULER_INTERVAL_SECONDS` | 内置调度周期（生产默认 60；0 关闭，改外部 cron 调 `/api/scheduler/run`） |
| `METRICS_TOKEN` | 可选；`/api/metrics` 的 Bearer 抓取令牌（不设则用管理员会话/网关） |
| `BACKUP_DIR` / `BACKUP_TIME` / `BACKUP_RETENTION_DAYS` | 可选；设置后内置调度每日自动备份 SQLite（默认 03:00 后、保留 7 天） |
| `PUSH_TIME` | 每日默认推送时间（默认 `09:00`） |
| `MAINTENANCE_RETENTION_DAYS` / `AUDIT_RETENTION_DAYS` | 业务/审计保留天数（默认 365/180，带上下限校验） |
| `DINGTALK_WEBHOOK` | 钉钉群机器人通知（不配用 LogNotifier） |
| `DINGTALK_APP_KEY` / `DINGTALK_APP_SECRET` / `DINGTALK_ROBOT_CODE` | 钉钉内部应用机器人通知（可复用现有机器人；需 `Robot.SingleChat.ReadWrite` 与通讯录查询权限；未配则回退 webhook/LogNotifier） |
| `DINGTALK_STREAM_ENABLED` | 设为 `1` 时开启钉钉 Stream 入站会话学习（专用机器人，只能有一个后端消费者；需机器人应用凭据） |
| `LLM_ENDPOINT` | 费曼 assist 的 LLM 端点（不配用启发式） |

## 部署

**Docker（推荐）**：

```bash
cp .env.example .env   # 修改密钥/钉钉 OAuth/域名
docker compose up -d --build
curl -fsS http://127.0.0.1:3000/api/health
```

生产经反向代理（Caddy/Nginx）HTTPS 暴露；首次管理员引导、备份恢复、systemd 示例、探活与排障见 **[docs/03-部署与运维.md](docs/03-部署与运维.md)**。

**备份/恢复**：

```bash
npm run backup -- ./learn.db ./backups      # 或 node scripts/backup-db.mjs <db> <outDir>
node scripts/restore-db.mjs <backup.db> <target.db>   # 停服后执行
node scripts/set-role.mjs <dbPath> <userId> admin     # 引导管理员
npm run smoke:dingtalk                      # 可选：真实钉钉联调（WSL 走 Windows dws；服务器直连需 DINGTALK_* 凭据）
```

设置 `BACKUP_DIR` 后内置调度器每日自动备份（见环境变量表与部署文档）；也可继续使用上面的备份脚本/外部 cron。

## 认证模型（摘要）

- **内嵌会话**：`GET /auth/login` 302 到钉钉授权页（带 state cookie）→ `GET /auth/callback` 用 code 换 token、取 unionId、自动建 learner 用户（已删除/合并账号拒绝）→ 种 `sl_session`（HMAC-SHA256、HttpOnly、SameSite=Lax、可选 Secure、默认 7 天）→ `GET /api/me` 返回身份；角色以数据库为准。
- **外部网关**：请求带 `x-user-id`/`x-role`/`x-gateway-sig`（`v1.<ts>.<nonce>.<hmac>`，覆盖 method/完整 target/ts/nonce/uid/role/body；±60s + nonce 防重放）。
- 静态托管仅 `GET /`、`GET /assets/*` 公开；写入接口需已认证。

## 文档

- [docs/02-题库生产与样例.md](docs/02-题库生产与样例.md) — 题库生产指南（YAML 样例）
- [docs/03-部署与运维.md](docs/03-部署与运维.md) — 部署、钉钉 OAuth 配置、备份恢复、指标与告警、监控排障
- [docs/openapi.yaml](docs/openapi.yaml) — OpenAPI 3 接口文档（由测试校验覆盖全部路由）
- [CONTEXT.md](CONTEXT.md) — 领域词汇与设计原则
- ADR：[0001](docs/adr/0001-backend-node-fastify-sqlite.md) · [0002](docs/adr/0002-v2-push-scheduler-and-privacy.md) · [0003](docs/adr/0003-v3-reports-and-privacy-contract.md)
- [CHANGELOG.md](CHANGELOG.md)

## 质量与门禁

- `npm run verify` 全绿（typecheck、typecheck:web、lint、coverage 阈值、test:web、build、build:web）。
- Git hooks（xp-gate）：pre-commit 跑 Gate 0–13（在非保护分支提交时免版本门禁）；CCN 基线 `.ccn-baseline.json` 用 `scripts/ccn-report.cjs --write-baseline` 刷新。
- CI：`.github/workflows/ci.yml`（后端 typecheck/lint/覆盖率/构建、前端 typecheck/测试/覆盖率/构建、Playwright e2e、安全供应链（生产依赖 audit + gitleaks 全历史 + checkov）、重复代码 jscpd、CCN 棘轮、Docker 构建与容器冒烟）。
- E2E：`npm run e2e`（Playwright，使用开发登录 + 真实构建产物 + 真实服务进程）。

## 已知限制 / 路线

- 月报订阅（`monthly`）可保存但暂不投递（周报已实现）。
- 真实规范题库需由组织导入（支持 JSON 批量导入 / YAML→JSON 脚本）；内置种子为演示题。
- 架构层边界由 `architecture.yaml` 声明并由 xp-gate Gate 6 layer checker 校验（`http → services → storage/domain` 等 12 层）。
- GitHub Actions：公开仓库使用免费标准 runner；私有仓库需确保 Actions 已启用并有可用额度。

## 许可

[MIT](LICENSE)
