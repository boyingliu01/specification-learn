# Feedback Log — sprint-20261226-93

- Delphi Design R1–R5：三位专家一致给出可操作意见并逐轮闭环（认证边界、答案泄露、must_know 契约、幂等、删除矩阵、审计）。
- code-walkthrough R1 专家 A：Critical A1（仅 admin 验签）→ 已修复；A4 删除清幂等 → 修复；A6 query canonical → 修复。
- 工具问题：Delphi 在 code-walkthrough 模式下三席工具预算耗尽（INVALID_NO_VERDICT/ERROR），已记为 DR-003；design/requirements 模式正常。
- 配置问题：`~/.config/xp-gate/.delphi-config.json` 的 base_url 原为 `https://gz3.nbotu.com/v1`，插件再拼 `/v1/chat/completions` 导致 404；已改为 `https://gz3.nbotu.com` 并在 `/tmp/.delphi-config.backup.json` 留备份。
- 设计到实现口径调整：must_know 新题也进入今日队列（不可跳过）；每日同题作答上限 3 次（第 4 次 429）；聚合最小样本 k=3（试点 20–30 人）；工资单口径以实现为准（已同步 spec AC-006）。
