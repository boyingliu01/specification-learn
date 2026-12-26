# Decisions — sprint-20261226-56 (v2)

## Decision DR-201 (design)
- Delphi DESIGN 9 轮 → 最终契约 §8–§13，R8 两席有效 APPROVED，R9 工具预算耗尽 → 记录并进入 BUILD。
## Decision DR-202
- 权威阈值：maxAnswersPerQuestionPerDay=3（第 4 次 429）、aggregateMinUsers=5（k≥5）。
## Decision DR-301 (verify)
- code-walkthrough 剩余 Major（租约续期、recheck_schedule 终态、markdown 全量转义、admin 写幂等、审计 detail 非 user_id PII）记入 BACKLOG，不阻塞合并；核心 Critical（通知竞态）已修复并有测试。
