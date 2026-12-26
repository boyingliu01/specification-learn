# ADR-0002: v2 推送/调度/费曼与隐私契约

## 状态
已采纳（2026-12-26，sprint-20261226-56）

## 决策
1. **Notifier 可插拔**：`Notifier` 接口（LogNotifier 默认 / DingTalkNotifier HTTP，fetch 注入）；消息模板纯函数、不含答案。
2. **调度器**：`Scheduler` 依赖 clock/random/notifier/仓库；`scheduler_runs(task, local_date, status, lease_expires_at)` 租约 + `notification_log` 的 partial unique index（status='sent'）保证幂等；`/api/scheduler/run` 仅 admin。
3. **业务日**：全局 `APP_TIMEZONE`（默认 Asia/Shanghai）+ `Intl.DateTimeFormat` 计算业务日（不写死 UTC+8）；checkin/上限/SM-2 同日门/通知幂等/抽考月份全部用业务日，`created_at` 仍 UTC。
4. **抽考**：`exam_pass(user_id, passed_at)` 为资格来源（admin 写入）；`exam_draw(local_month, user_id, question_ids_json, status)` + partial unique `WHERE status<>'invalid'`；`definitely_failed` 通知失败可 invalid 重抽，unknown 不 invalid；每用户每自然月最多 2 次 draw。
5. **费曼**：文字版提交（20–2000 字，feynman 型已发布题，注入 random 按 10% 抽样），人工抽检（admin），提交计入 checkin、不计 attempt/memory；practice/today 不返回 feynman 题。
6. **隐私/删除**：`user_deleted` 以 `hmacSha256(TOMBSTONE_SALT, user_id)` 为主键（不存明文）；`AUDIT_SALT` 独立轮换不影响墓碑；`DELETE /api/users/:id/data` 覆盖 v2 全部含 user_id 表并把 audit detail 递归值假名化；`ALLOW_INSECURE_SALT=1` 才允许测试盐，代码无默认盐常量。
7. **统计口径**：`aggregateMinUsers=5`（k≥5，防再识别）；`maxAnswersPerQuestionPerDay=3`（第 4 次 429）。
8. **通知内容安全**：link 解码到不动点后按段校验（禁 `//`、`.`、`..`、括号、空白、反斜杠、控制字符），白名单字符集；发送前查 push_enabled/静默时段/weekly_limit（硬约束）。

## 被否决的备选方案及理由
- **在 HOST 侧做真实钉钉租户联调**：需要真实企业应用凭据与内网回调，无法在测试环境验证；改用可注入 fetch 的 HTTP 客户端 + 单测覆盖 payload/重试。
- **把业务日固定为 UTC+8**：不可配置，跨地区组织无法用；用 Intl + 可配置 `APP_TIMEZONE` 并在启动期白名单校验。
- **墓碑键使用可轮换的 AUDIT_SALT**：轮换后旧墓碑无法匹配，已删除用户会重新进入队列；改为独立不可轮换 `TOMBSTONE_SALT`。
- **通知唯一索引覆盖所有 status**：skipped/failed 会占用当日键导致无法补发；改为 partial unique `WHERE status='sent'`。
- **费曼 AI 打分**：可靠性争议（docs/01 §3.4），只做人工抽检。
