# Decisions — sprint-20261226-62 (v3)

## Decision DR-401
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v3 设计 5 轮（R1–R3 多席 REQUEST_CHANGES：k 由调用方控制/高危题未按用户去重/latency 时长不可信/遗忘曲线 gap=0 桶/路由数不一致；R4：attemptsPerActiveUser 无 k 门槛/CSV 注入/授权矩阵；R5：1 席 APPROVED 无 Critical 遗留，另两席工具预算耗尽）
- **Choice**: 逐轮闭环并落盘 §8 最终契约，R5 一席 APPROVED 后进入 BUILD
- **Rationale**: 所有 Critical 已转为可测契约；剩余为非阻塞 Minor（残留措辞、个人报告豁免 k 说明）
- **Timestamp**: 2026-12-26T13:50:00Z

## Decision DR-402
- **Phase**: 2/6 DESIGN
- **Question**: 个人报告是否同样受 k≥5 约束？
- **Choice**: 个人报告豁免 k（本人数据；admin 查看也仅限已授权）；组织级聚合严格 k≥5
- **Timestamp**: 2026-12-26T13:50:00Z
