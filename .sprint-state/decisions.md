# Decisions — sprint-20261226-32 (v5)

## Decision DR-701
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v5 设计 7 轮（R1: 1 REQUEST_CHANGES；R2: 1 APPROVED + 5 Major；R3: SEC-1 Critical（未注册回退 header role 提权链）；R4: A-1/SEC-1/2 Critical（角色权威、bootstrap、legacy 旁路）；R5: F1/SEC-1 Critical（deleted→learner 矛盾、墓碑硬拒绝）；R7: 3/3 APPROVED 100%）
- **Choice**: 逐轮闭环并落盘 §7–§11；R7 三席 APPROVED 后进入 BUILD
- **Timestamp**: 2026-12-27T00:40:00Z

## Decision DR-702
- **Phase**: 2/6 DESIGN
- **Question**: 测试兼容（v1-v4 测试用 header admin/editor）
- **Choice**: AppConfig.bootstrapUsers（测试 helper 注入 {admin:admin, editor:editor}）；u1.. 默认 learner；现有 108 测试通过 helper 调整后保持通过
- **Timestamp**: 2026-12-27T00:40:00Z
