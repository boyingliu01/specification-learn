# ADR-0003: v3 学习报告与隐私契约

## 状态
已采纳（2026-12-26，sprint-20261226-62）

## 决策
1. v3 全部统计从现有表（attempt/memory_state/question/feynman_submission）派生，**不新增表**。
2. 隐私门槛 k 固定于服务端 `aggregateMinUsers=5`，请求参数忽略；样本一律按 distinct users 计数（维度/题/遗忘曲线桶）；小样本返回空/null+suppressed。
3. 不引入 `minutesPerWeek`（`latency_ms` 是客户端自报不可信），改为 `attemptsPerActiveUser`（期间 attempts / distinct users，users<k 时 null + suppressed）。
4. CSV 导出：`section,key1,key2,value`，UTF-8 BOM，公式注入转义（= + - @ \t \r 前置 '），写 `audit_log(report.export)`；日期窗口缺省 30 业务日、上限 400 天。
5. 路由：forgetting-curve/weaknesses/report = admin；users/:id/report = requireRole + selfOrAdmin（跨用户 404）。
6. 日期过滤按业务日（APP_TIMEZONE）比较；统计排除 deleted 用户。
7. 加固：`app.ts` attempts 队列 limit 读 `config.limits.maxAnswersPerQuestionPerDay`；`latency_ms` 仅收整数 0–600000。

## 被否决的备选方案及理由
- **`?k=` 查询参数控制统计门槛**：调用方传 k=1 即绕过 k≥5 反再识别门槛；固定服务端配置。
- **用 `latency_ms` 推导学习时长**：客户端自报、无上限、可操纵；删除该指标。
- **物化报表表**：增加迁移与一致性负担；v3 只读派生，数据量试点级足够。
- **hardest 仅 attempts≥k**：单用户多次答错即可上榜，泄露个人表现；弱点题改为 users≥k && attempts≥k（hardest 保留向后兼容）。
