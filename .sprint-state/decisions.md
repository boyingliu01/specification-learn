# Decisions — sprint-20261226-62 (v3)

## Decision DR-401
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v3 设计 5 轮（R1–R4 Critical：k 由调用方控制、高危题未按用户去重、latency 时长不可信、遗忘曲线 gap=0 桶、路由数、attemptsPerActiveUser 无 k 门槛、CSV 注入、授权矩阵）
- **Choice**: 逐轮闭环并落盘 §8 最终契约，R5 技术席 APPROVED 后进入 BUILD
- **Timestamp**: 2026-12-26T13:50:00Z

## Decision DR-402
- **Phase**: 2/6 DESIGN
- **Question**: 个人报告是否受 k≥5 约束？
- **Choice**: 个人报告豁免 k（本人数据）；组织级聚合严格 k≥5

## Decision DR-501 (verify)
- **Phase**: 4/6 VERIFY
- **Question**: code-walkthrough 剩余 Major（周触达/mustKnow passRate 的 k 下限、删除口径统一、分桶按业务日差、同毫秒并列、独立 maxLimit、跨用户读审计、latency 400 区分）
- **Choice**: 记入 BACKLOG（v4 候选），不阻塞合并；Critical/Major 可验证缺陷（F1–F4/S5）已修复并有测试
- **Timestamp**: 2026-12-26T14:00:00Z
