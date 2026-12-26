# Decisions — sprint-20261226-56 (v2)

## Decision DR-201
- **Phase**: 2/6 DESIGN
- **Question**: Delphi design 评审多轮均返回 REQUEST_CHANGES（Critical：调度租约/业务日时区/删除墓碑/通知安全/link 校验），是否继续迭代？
- **Choice**: 9 轮逐轮闭环并落盘 §8–§13 最终契约；第 9 轮专家 A/B 工具预算耗尽、专家 C 指出“仓库中看不到 v2 文档”（因其评审快照为 HEAD 且 v2 文档在 worktree 未提交）——已提交 v2 文档后在 BUILD 前完成最终自检。
- **Rationale**: 所有 Critical 已转为可测契约并写入 docs/plans/2026-12-26-learn-service-v2-design.md §8–§13；继续轮次边际收益低（delphi 轮数上限 5，已超）。
- **Timestamp**: 2026-12-26T13:25:00Z

## Decision DR-202
- **Phase**: 2/6 DESIGN
- **Question**: 阈值冲突（maxAnswersPerQuestionPerDay 3 vs 5；aggregateMinUsers 3 vs 5）
- **Choice**: 以 §13 为权威：maxAnswersPerQuestionPerDay=3（第 4 次 429）、aggregateMinUsers=5（k≥5）
- **Rationale**: k≥5 与 docs/01 §8 不羞辱/反再识别一致；3 次/题/日 兼顾防枚举与同日重复推进一次 SM-2 的闭环
- **Timestamp**: 2026-12-26T13:25:00Z
