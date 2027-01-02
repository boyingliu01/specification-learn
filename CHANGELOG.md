# Changelog

## [0.13.1] - 2027-01-03

### Fixed
- 聊天功能 CCN 收敛：拆分 `ChatService.handleRecheckAnswer` / `parseOrdering`，并将 `buildApp` 的 unionId 解析器移到顶层，修复 CI Complexity ratchet 失败

## [0.13.0] - 2027-01-02

### Added
- 钉钉会话学习入口：新增 Stream 入站客户端（`DINGTALK_STREAM_ENABLED=1`）、`chat_session`/`chat_inbound_event` 表与会话服务；用户可在 1:1 机器人会话内回复答案完成每日一练/抽考，支持命令（今日一练/下一题/跳过/抽考/继续/出处/我的进度/退出/帮助），按 msgId 幂等去重
- 每日/抽考推送文案内嵌可作答题目与规范链接；抽考按题顺序收集答案后统一判分并返回结果
- 内置种子题改为 Java 编码规范中明确标注「此规范有必考题」的 7 条强制规则（JAVA-0015/0023/0045/0054/0115/0116/0117），均标记 `must_know`；批量种子保留为普通练习题（非必考）

## [0.12.15] - 2027-01-02

### Changed
- 答题页按钮状态：提交后原「换一题」变为「下一题」并使用主按钮高亮蓝色，提示用户继续下一题；补充 Playwright 断言

## [0.12.14] - 2027-01-02

### Fixed
- 判分兼容「选项全文」与「选项字母」：题干选项形如 `A: ...`、答案为 `B` 时，前端提交完整选项文本也会正确判分；单选/多选/情景/判断均适用（排序题仍按项顺序严格比较），补充单测与 Playwright 回归用例

## [0.12.13] - 2027-01-02

### Fixed
- 多选题作答 UI：Practice 与 Recheck 页面改为复选框多选并提交数组答案（与后端 multi 判分契约一致）；补充 Playwright 用例

## [0.12.12] - 2027-01-02

### Fixed
- 保持 `PracticeService.attempt` 的 CCN 在基线内（移除 `source_url` 附加分支），修复 CI Complexity ratchet 失败

## [0.12.11] - 2027-01-02

### Added
- 题目新增可选 `source_url`（http/https 规范条款链接）：创建/导入/编辑/修订均支持，答题前明确展示「依据规范」及「查看规范条款」链接，答题结果与每日推送文案同步展示；新增 `normalizeSourceUrl` 校验（拒绝 `javascript:` 等非 http(s) 协议）
- 排序题作答 UI：Practice / Recheck 页面支持上移/下移调整题目项顺序并提交数组答案

### Fixed
- 后台题目编辑保存时兼容 snake_case 补丁字段（`source_url`、`must_know`、`time_limit_sec`），修订版本保留 `source_url`

## [0.12.10] - 2027-01-02

### Fixed
- 钉钉内部应用机器人解析 unionId：真实联调发现 `topapi/v2/user/getbyunionid` 在钉钉侧为非法 ApiName（errcode 22），改为实际有效的 `topapi/user/getbyunionid`（同一应用凭据下返回 userid），并补充回归断言；更新部署文档
- 端到端联调修复通知深链：模板链接改为前端实际支持的 hash 路由（`/#/practice?question=...`、`/#/learn`、`/#/recheck/<taskId>`），抽考消息链接到具体任务，Web 路由支持 query 参数，Practice 支持 `?question=` 直达题目；新增可选 `PUBLIC_BASE_URL` 让钉钉消息里的链接可点击（默认相对路径）；补充单测与 Playwright 深链用例

## [0.12.9] - 2027-01-02

### Fixed
- 钉钉真实联调入口适配本机环境：WSL 不能直接执行 dws shim/直连钉钉时，`npm run smoke:dingtalk` 自动经 Windows `cmd.exe` 调用 `%APPDATA%\npm\dws.cmd`，验证 `dws version`、`auth status` 与 `chat bot search`（只读，不自动发送消息）；部署服务器/容器可显式设置 `DINGTALK_SMOKE_MODE=direct` 使用应用凭据做 gettoken/机器人发送冒烟
- README、部署文档 §4.2 与 `.env.example` 补充 WSL 使用 Windows dws（含 `DWS_WINDOWS_CMD`、`dws auth login`）的说明

## [0.12.8] - 2027-01-02

### Changed
- P2 复杂度清理：5 个路由模块全部改为顶层 handler + `withCtx` 绑定，移除高 CCN 注册函数（learning 109→≤10、users 83→≤10、admin 66→≤10、questions 60→≤10、auth 20→≤10）；`repositories.ts` 拆分出 `governance-repositories.ts`（154 行）与 `question-revision-repository.ts`（59 行），主文件 1091→880 行；`app.ts` 的 preHandler 辅助函数移到顶层并抽出 `createPreHandler`
- 新增 `docs/openapi.yaml`（OpenAPI 3，覆盖 84 个路径 / 93 个操作）及 `test/openapi.test.ts` 路由覆盖校验
- 新增 Prometheus 指标端点 `GET /api/metrics`（管理员会话/网关或 `METRICS_TOKEN` Bearer），记录请求/错误计数、业务计数、通知失败、调度器最近运行时间与 backup 状态；部署文档补充抓取配置与告警建议
- 新增内置定时备份：设置 `BACKUP_DIR` 后调度器每日 `BACKUP_TIME`（默认 03:00）执行 SQLite 在线备份并按 `BACKUP_RETENTION_DAYS` 清理；维护 UI/管理 API 支持 `backup` 任务；`scripts/dingtalk-smoke.mjs` 提供真实钉钉凭据联调入口
- README/部署文档补充指标、备份、钉钉联调与 OpenAPI 说明；测试数量更新为 212 后端 / 19 web

### Removed
- `.ccn-baseline.json` 高复杂度债务从 61 条/standing 141 降至 31 条/standing 127：清理 11 条路由基线、3 条 scheduler 基线；将 `repositories.ts` 多行 SQL 占位符改为命名参数以消除误计 CCN（14 条 insert/upsert 基线）

## [0.12.7] - 2027-01-02

### Changed
- 开发依赖升级：根与 web 的 `vitest`/`@vitest/coverage-v8` 升级到 4.1.12，web `jsdom` 升级到 31.3.0，`npm audit`（含开发依赖）0 漏洞
- 覆盖率配置：根 `vitest.config.ts` 增加 `json`/`json-summary` reporter；web 增加 `coverage` 脚本与 v8 覆盖率阈值（语句 80/分支 60/函数 75/行 80），并补充 api/router/format 单测
- CI 增强：新增 Security & Supply Chain job（`npm audit --omit=dev`、gitleaks 全历史、checkov）、Docker build + 容器冒烟 job；Backend 增加 jscpd 重复代码与 CCN 棘轮检查；Web 增加覆盖率检查
- UI 可访问性/响应式：`App.vue` 增加跳过导航链接、`nav` aria-label、`main#main`、`focus-visible` 样式与 ≤720px 响应式布局（表格横向滚动、导航换行等）
- 浏览器 e2e 从 3 条扩展到 6 条：新增管理员维护页（清理预览+调度触发）、学习者打开抽考任务、费曼复述提交流程
- 新增 `architecture.yaml`（12 层边界）并移除 `.architecture-skip`，Gate 6 现在实际执行层边界检查

### Fixed
- 开发依赖审计告警（vitest/tinypool critical、jsdom/parse5 high）全部消除
- web 覆盖率门槛由 0 提升到 97% 语句 / 90% 分支（覆盖逻辑模块）

## [0.12.6] - 2027-01-01

### Fixed
- CI Web job：`web/` 缺少 `@types/node` devDependency，干净安装后 `tsc --noEmit` 报 `Cannot find type definition file for 'node'`；补齐依赖并更新 `web/package-lock.json`
- 前台验证：Backend 与 E2E job 在公开仓 runner 已成功，Web job 修复后重跑

## [0.12.5] - 2026-12-31

### Changed
- 为公开仓库做准备：将内部方案/设计/sprint 复盘文档移出到私有资料仓，并重写公开 git 历史以去除这些文件与内部项目名称引用
- 文档脱敏：`.env.example`、`docs/03-部署与运维.md`、README、CHANGELOG 中的内部项目名改为通用表述；ADR/CONTEXT/docs/02 中指向已移出方案文档的引用改写
- 新增 MIT `LICENSE`；`.gitignore` 忽略本地门禁证据文件

## [0.12.4] - 2026-12-30

### Fixed
- 钉钉内部应用机器人通知（走查补充）：HTTP 200 但 `invalidStaffIdList` / `flowControlledUserIds` 非空时判为失败，避免静默丢通知；测试补充

## [0.12.3] - 2026-12-30

### Fixed
- 钉钉内部应用机器人通知（代码走查复核）：
  - `getAccessToken` 增加并发 single-flight，避免多路并发重复 `gettoken` 造成 token 抖动；
  - `resolveUserId`（getbyunionid）纳入同样的 token 失效刷新重试与 5xx/429/网络退避逻辑（原先只做单次请求）；
  - 测试补充并发 token 去重与 getbyunionid 认证失效刷新

## [0.12.2] - 2026-12-30

### Fixed
- 钉钉内部应用机器人通知（代码走查问题）：
  - token 失效（HTTP 401/403 或业务 token 错误码）自动清缓存并重取重试一次（不再对过期 token 耗尽重试）；
  - 仅对网络错误 / 5xx / 429 做有限指数退避重试，4xx 直接失败；
  - 明确不做跨渠道自动降级（内部应用机器人失败不广播到群 webhook），失败记入 notification_log；
  - 测试补充 token 刷新、4xx 不重试、错误信息不含 appSecret
- 文档补充机器人失败语义与至少一次投递说明

## [0.12.1] - 2026-12-30

### Added
- 钉钉内部应用机器人通知（`DingTalkAppNotifier`）：复用现有内部应用凭据 + `DINGTALK_ROBOT_CODE`，通过 `v1.0/robot/oToMessages/batchSend` 发送 1:1 机器人消息；只做出站、不占用 Stream 入站连接，可与已占用入站 Stream 的其他后端共用同一机器人；用户 unionId→staff userid 自动解析并缓存到 `users.dingtalk_userid`；带重试与错误分类
- 环境变量 `DINGTALK_APP_KEY`/`DINGTALK_APP_SECRET`/`DINGTALK_ROBOT_CODE`（回退 `DINGTALK_CLIENT_ID/SECRET`）；通知优先级：内部应用机器人 > `DINGTALK_WEBHOOK` > LogNotifier
- `users` 表增加 `dingtalk_userid` 列（幂等迁移）
- 测试 `test/dingtalk-app.test.ts`（notifier 单测 + app 接线端到端）

### Changed
- `src/app.ts` 的 `preHandler` 拆分为小函数（isAuthFreePath/handleStaticPath/applySessionIdentity/gatewayAuthFailed/gatewayIdentityHeadersInvalid/assignGatewayIdentity），`envConfig` 拆出 `envSecrets/envScheduler/envPaths/envRetention/envBaseConfig`，CCN 保持在基线内
- `.env.example`、README、`docs/03-部署与运维.md` 补充钉钉机器人复用说明

## [0.12.0] - 2026-12-29

### Added
- 内嵌钉钉 OAuth 登录：`/auth/login`、`/auth/callback`、`/auth/logout`、`/auth/config`；HMAC 签名会话 cookie（HttpOnly、SameSite=Lax、Secure 可配）、`GET /api/me`；首次登录自动创建 learner；开发登录仅非 production 且 `AUTH_DEV_LOGIN=1` 生效
- 进程内调度循环（daily/due/recheck/weekly/cleanup，生产默认 60s，`SCHEDULER_INTERVAL_SECONDS` 可配/可关）；维护页调度面板可手动触发并查看状态
- Web：App 用 `/api/me` 引导身份；登录页支持钉钉登录/开发登录；**用户管理**页（注册/改角色/禁用启用/合并/注销数据）；题库管理支持新建/编辑/送审/发布/退役/修订/JSON 批量导入；学习页显示我的抽考、提醒偏好、周报订阅；推荐题可直接作答
- API：`GET /api/recheck/mine`；练习作答支持 `source=recommend`
- Playwright 浏览器 E2E（`npm run e2e`，3 条真实流程）；CI 增加 e2e job
- 部署：`Dockerfile`（多阶段、非 root、HEALTHCHECK）、`docker-compose.yml`、`.env.example`、`.dockerignore`
- 运维脚本：`scripts/set-role.mjs`、`scripts/backup-db.mjs`（SQLite 在线备份）、`scripts/restore-db.mjs`
- 文档：`docs/03-部署与运维.md`、README 重写

### Changed
- `src/app.ts` 拆分为 `src/routes/{auth,questions,learning,users,admin}.ts` + `context.ts`/`guards.ts`（app.ts ~1060 行 → 239 行）
- `validateQuestionInput` 拆分为小校验函数（CCN 45 降至阻塞阈值以下，不再进入基线）
- `/api/health` 的 version 改为读取 `package.json`
- CCN 基线刷新（路由模块加 `@no-test-required` 说明，由 API 集成测试覆盖）

### Fixed
- Docker 构建：better-sqlite3 在 slim 基础镜像无预编译且缺构建工具 → 构建阶段改用 `node:24-bookworm`（自带 python3/make/g++）；镜像构建与冒烟（health 200、SPA 200）已验证
- CI workflow 顶层 permissions 与 e2e job

### Tests
- 后端 27 files / 196 tests、web 16 tests、e2e 3 tests 全通过；覆盖率 94.7%；lint/tsc 通过

## [0.11.2] - 2026-12-29

### Fixed
- CI workflow 添加 `permissions: contents: read`（修复 Gate 7 IaC / checkov CKV2_GHA_1）

## [0.11.1] - 2026-12-29

### Fixed
- CCN 门禁恢复：以官方 `ccn-report.cjs` 重新生成 `.ccn-baseline.json`（修复旧基线的 key 格式），并 vendored `scripts/ccn-report*.cjs` / `ccn-*.cjs` / `cognitive-baseline.cjs` 作为复杂度验证器（pre-commit Gate 3 需要）
- 将两个匿名路由回调（recheck/schedule、scheduler/status）命名，避免验证器对匿名一行函数误归属 CCN
- eslint 忽略 vendored 的 ccn 工具脚本

### Added
- `.github/workflows/ci.yml`：后端（typecheck/lint/coverage/build）+ 前端（typecheck/test/build）CI
- `npm run verify` 扩展为 typecheck + typecheck:web + lint + coverage + test:web + build + build:web
- 后端覆盖率阈值（statements/lines 85%、branches 70%、functions 80%，范围 `src/**`）
- `web/src/env.d.ts`（vite/client + `.vue` 模块声明）与 `web` typecheck 脚本
- README 全面重写（功能/目录/脚本/环境变量/文档/门禁）

## [0.11.0] - 2026-12-28

### Added
- GET /api/questions 搜索筛选 [admin/editor]：q（题干/解析/来源/选项/标签子串）、type、difficulty、tag、limit(1..100)、offset；返回 {questions,total}
- GET /api/practice/recommend [本人或 admin]：due（must_know 优先）→ weak（薄弱维度）→ fresh，≤10，剥离答案
- report_subscription 表 + GET/PUT /api/users/:user_id/report-subscription [selfOrAdmin]（frequency weekly|monthly；新建默认 enabled=false；审计；DELETE user data 清理）
- 周报通知：NotificationKind 'weekly'；POST /api/scheduler/run {task:'weekly'} [admin]（上一 ISO 周窗口、本地时区边界、同周幂等、仅统计数字）
- web：AdminQuestions 搜索/筛选；Practice "按薄弱点推荐"；Learn 周报订阅开关

### Fixed
- 周报窗口按业务时区本地 00:00 换算 UTC 时刻
- 订阅 PUT 不隐式启用
## [0.10.0] - 2026-12-28

### Added
- 题目修订血缘：question_revision.root_id/parent_id（migrate 回填）；revise 写 root/parent；GET /api/questions/:id/lineage；GET /api/questions/revisions?root_id=
- 修订发布：POST /api/questions/:id/publish-revision [admin]（同 root 旧 published 自动 retired + 每条 retired 审计；事务内）
- 旧 publish/review/retire 对 revision-backed 成员 → 409 use_publish_revision；DELETE 有 revision 的成员 → 409 has_revisions
- 清理调度：POST /api/scheduler/run {task:'cleanup', dry_run?} [admin]（租约 / dry_run 不占租约 / config retention ≥90 fail-fast / audit ≥180）
- 难度分布：GET /api/stats/difficulty [admin]
- web：AdminStats 难度分布条形；playwright e2e 配置 + smoke 用例（web/e2e）

### Fixed
- 清理 dry_run 不再占用当日租约
- publish-revision 404 顺序、retired 审计、并发事务
## [0.9.0] - 2026-12-27

### Added
- 运维清理：POST /api/admin/maintenance/cleanup [admin]（默认 dry_run=true；retention_days 7..3650 default 365；audit_retention_days 180..3650 default 180；删 idempotency/nonce/notification_log/learning_session/recheck_grades/recheck_task/audit_log（排除 maintenance.cleanup/audit.purged）+ audit.purged + maintenance.cleanup 审计；事务）；GET /api/admin/maintenance/stats
- 题目版本化：question_revision 表；PATCH 内容写 revision；POST /api/questions/:id/revise [admin] 复制为 ${id}-v${n} draft（事务内查重）；GET /api/questions/:id/revisions
- GET /api/stats/recheck [admin]?months=6：按月 draws/completed/failed/passRate（users<5 → suppressed）；report 加 recheck 摘要
- GET /api/feynman/submissions [本人或 admin]（limit 1..100、offset、items 含 assist、total）
- GET /api/health 返回 {ok, version, time}（不暴露 counts）
- web：#/feynman 页面（提交列表+表单+assist 摘要）；#/admin/maintenance 页面（行数统计 + dry run 预览/执行）
## [0.8.0] - 2026-12-27

### Added
- GET /api/recheck/:id/questions [learner/editor/admin 本人或 admin]：返回 {task_id,user_id,question_ids,questions,missing}（剥离答案；非 published 题进 missing）
- GET /api/recheck/:id/result [本人或 admin]：recheck_grades 快照（task 作用域），{total,judgeable,correct,passed,partial,draw_status,items}；未判分 409 not_graded
- 新表 recheck_grades（提交时快照每题正确性）
- GET /api/questions/:id/learner：learner 可读的剥离题面
- GET /api/questions/:id/feedback [admin]：该题全部反馈（含 user_id）
- web：Recheck 页用新端点 + 结果页每题对错 + 反馈按钮；Practice 结果区"这题有问题"（reason 下拉）；AdminFeedback 题干预览/reason 中文/note/状态切换；AdminStats 遗忘曲线条形图 + 薄弱点区块；labels.ts

### Fixed
- result passed 分母 = task 题集总数（快照不完整 → partial + 不通过）
- result items 只含 task 题集
## [0.7.0] - 2026-12-27

### Added
- web/ 前端（Vue 3 + Vite + TS，手写 hash 路由）：学习页（每日一练/学习页/抽考页）+ 管理后台（首页概览/题库/反馈队列/统计/审计）
- 后端静态托管：GET /、GET /assets/*（路径规范化+realpath 防穿越、隐藏文件/目录 404、非 GET 405、nosniff+CSP+no-cache）
- GET /api/admin/dashboard [admin] 聚合端点
- server.ts 生产 fail-fast（NODE_ENV=production 缺 GATEWAY_SECRET → 退出）
- 根 scripts：build:web / test:web

### Fixed
- 无 GATEWAY_SECRET 时非 public 路由一律 401（不信任客户端 x-role 头）
- eslint 忽略 web/dist
## [0.6.0] - 2026-12-27

### Added
- last-admin 保护（事务内：降级/禁用/合并/被删/自删；bootstrap admin 存在时允许自删）+ GET /api/users/stats
- union_id_history 墓碑（HMAC union_key）：合并/删除后 union 不可经 register/resolve/callback 复活
- 用户合并 POST /api/users/:id/merge [admin]：原地迁移 11 表 + recheck_schedule；源 status=merged union NULL；源请求 403 account_merged
- 限流：recheck attempts 每用户 24h ≤5（429）；feedback 全局每用户 24h ≤20（429）
- 审计增强：GET /api/admin/audit?action=&actor=&target=&from=&to=（SQL 过滤）；GET /api/admin/audit/export CSV（逐字段转义+BOM+audit.export）；GET /api/admin/overview
- 钉钉 OAuth mock：POST /api/auth/dingtalk/callback [admin]（默认关闭 dingtalkOauthEnabled；code mock:<union>；自动注册 learner；限流 100/24h；审计 union_key 摘要）
- assist 异步：assist_jobs 表 + assist?async=1（202 job）+ GET jobs/:id + POST jobs/process；删除用户级联 assist_jobs

### Fixed
- merge 事务内 per-table try/catch 吞异常 → 异常回滚
- register 未查 union 墓碑 → 403（防账号复活）
- 审计导出逐字段公式注入转义
## [0.5.0] - 2026-12-27

### Added
- 用户注册与身份解析：users 表 + POST /api/users/register、GET /api/users、GET /api/users/:id、PUT /api/users/:id/role、POST /api/users/:id/disable|enable、POST /api/auth/resolve
- 身份解析执行点：墓碑 403 account_deleted → disabled 403 account_disabled → min(DB role, header role) → BOOTSTRAP_USERS → learner（header 永不提升）
- 学习时长：learning_session 表 + POST /api/practice/sessions（单活跃、30 分钟上限）+ POST /api/practice/sessions/:id/end（本人、幂等）+ GET sessions；报告 learningMinutesPerWeek
- 抽考判定：POST /api/recheck/:id/attempts（绑定 active exam_draw；feynman 不计 judgeable；judgeable=0 → 409+invalid；通过 ceil(0.6*n) → completed + exam_pass；未通过 failed；重复 409）；POST /api/recheck 排除 feynman
- 费曼 LLM 辅助（不判分）：HeuristicReviewer 默认 + LlmReviewer（LLM_ENDPOINT https、5s 超时、失败回退）+ POST /api/feynman/submissions/:id/assist + assist_json
- 批量种子：src/seed.ts 60 题（must_know 10、4 题型、draft）+ POST /api/questions/seed?bulk=1

### Fixed
- 墓碑用户自读/自删仅本人路径放行（防 IDOR）
- 删除用户级联 users/learning_session
## [0.4.0] - 2026-12-26

### Added
- 题目反馈复审流：POST /api/questions/:id/feedback（仅 published；reason 枚举；comment≤500；同用户同题 open 幂等；24h ≤3 条 429；身份取会话）
- 复审队列 GET /api/questions/feedback/queue（admin；limit/offset/total）
- 处置 POST /api/questions/:id/feedback/resolve（retire/revis/dismiss；顺序与审计 question.feedback.resolve）
- 种子 POST /api/questions/seed（4 道 docs/02 样例题 draft，幂等）+ scripts/seed-questions.mjs
- 报告健壮性：周触达/mustKnow passRate/coverageRate 小样本 null+suppressed；报告数据白名单 published 题；遗忘曲线按业务日差；个人报告不套 k；admin 读他人报告写 report.read 审计
- GET /api/admin/audit?action=&limit=（SQL 过滤 + 1..500 校验）
- 反馈级联：删除用户/题目硬删时删除 question_feedback

### Fixed
- audit action 过滤在 SQL 层（先过滤再 limit）
- feedback 队列分页与总数
- resolve 多语句写入事务化

## [0.3.0] - 2026-12-26

### Added
- 遗忘曲线 `GET /api/stats/forgetting-curve`（same-day/1-7d/8-30d/31-90d/>90d 桶，firstAttemptRate）
- 薄弱点 `GET /api/stats/weaknesses`（维度/题 wrongRate 排序，distinct users≥k，forgottenMustKnow 计数）
- 个人学习报告 `GET /api/users/:user_id/report`（from/to 默认 30 业务日、维度/薄弱点/曲线/mustKnow/memory/feynman）
- 组织月度报告 `GET /api/stats/report?month=&format=json|csv`（weekly 周触达、must_know、hardest、CSV 导出）
- 隐私：k 固定服务端 aggregateMinUsers=5（请求参数忽略）；attemptsPerActiveUser 小样本 null+suppressed
- CSV 公式注入转义 + UTF-8 BOM + audit report.export；日期窗口 ≤400 天

### Fixed
- app.ts attempts 队列 limit 改读 config；latency_ms 仅接受整数 0–600000
- forgetting-curve 非法 from/to 返回 400（不静默全量）
## [0.2.0] - 2026-12-26

### Added
- 可插拔 Notifier（LogNotifier / DingTalkNotifier，markdown 转义、重试、failureClass）
- 通知服务：claim-before-send 幂等、push_enabled/quiet_hours/weekly_limit 过滤、notification_log
- 调度器：daily/due/recheck 任务 + scheduler_runs 租约（no-op 不锁日）
- 延迟抽考自动化：exam_pass、exam_draw（部分唯一索引）、POST /api/recheck/schedule、runRecheck
- 费曼复述（文字版）：提交/抽样 10%/抽检/统计；practice/today 不含 feynman 题
- 题库审核发布后台接口：review/publish/retire + pending 列表
- 业务日 APP_TIMEZONE（Intl）；墓碑 TOMBSTONE_SALT HMAC；audit detail 递归假名化；删除级联覆盖 v2 表；restore
- 用户偏好：push_enabled/push_time/weekly_limit/quiet_hours
- 统计聚合 k≥5

### Changed
- 业务日判定从 UTC 改为全局 APP_TIMEZONE（默认 Asia/Shanghai）
- maxAnswersPerQuestionPerDay=3（第 4 次 429）
- 删除/墓碑：user_deleted 以 HMAC 摘要为主键（不存明文）

## [0.1.0] - 2026-12-26

### Added
- learn-service v1 后端 MVP（Node/TypeScript/Fastify/better-sqlite3）
- 题库 CRUD + 状态机（draft→review→published→retired）+ JSON 批量导入（白名单、仅 draft、≤200）
- 微考核：今日一题队列（must_know 优先不可跳过）、答题判分、解释/出处/相似题
- SM-2 记忆排期（阶梯 1/3/7/14/30/90，>6 次 ×1.5 封顶 365，ease clamp(1.3,3.0)，答错 3 天重推）
- 个人学习数据：progress / wrong-questions / memory；DELETE 用户数据级联 + 墓碑
- 基础统计：overview / dimensions / must-know / hardest（聚合 k≥3）
- 认证授权：网关 HMAC 签名（所有非公共路由 fail-closed）+ 角色矩阵 + 审计日志
- 幂等（Idempotency-Key）、每日同题作答上限（第 4 次 429）、延迟抽考最小 API
- 设计文档、ADR-0001、CONTEXT.md、specification.yaml

### Security
- learner 响应剥离 answer/explanation；跨用户访问返回 404；published 不可编辑；import 禁止 published

### Tests
- 38 个 vitest 用例（domain/auth/questions/practice/stats），覆盖率 92.5%
