# Decisions — sprint-20261226-13 (v4)

## Decision DR-501
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v4 设计 5 轮（R1: 2 APPROVED + 4 Major；R2: 2 APPROVED；R3: S-1/S-2 Critical（删除级联缺失、user_id 外部传入）→ 已闭环 §8；R4: 2 APPROVED + 3 澄清；R5: 2 APPROVED）
- **Choice**: 逐轮闭环并落盘 §7–§10 最终契约，R5 两席 APPROVED 后进入 BUILD
- **Rationale**: 所有 Critical 已转为可测契约；剩余 Minor（限流归因、resolve 重试语义、report.read 字段）已在 §10 澄清
- **Timestamp**: 2026-12-26T14:20:00Z
