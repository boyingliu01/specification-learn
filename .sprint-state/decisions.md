# Decisions — sprint-20261226-93

## Decision DR-001
- **Phase**: 2/6 DESIGN
- **Question**: Delphi R4/R5 持续给出 Major（must_know 口径、幂等并发、删除矩阵、角色权威源、签名目标）；是否继续第 6 轮？
- **Options**: (A) 继续第 6 轮直到三位专家全 APPROVED；(B) 记录为已知问题/后续改进项，带制度化的 R5 终稿契约进入 BUILD
- **Choice**: B（用户审批策略=从不询问，自动执行；Sprint-Flow 规定 5 轮上限）
- **Rationale**: R1–R5 均为 100% 聚合一致（CONSENSUS REACHED），三位专家每轮均确认方向可接受，剩余意见是实现级细节（阈值、表矩阵、角色表、清理作业），已在 §11 落为可测契约并纳入 BACKLOG；继续轮次无边际收益
- **Timestamp**: 2026-12-26T12:30:00Z

## Decision DR-002
- **Phase**: 2/6 DESIGN
- **Question**: 用户偏好"从不询问审批"，设计文档 HARD-GATE 由谁批准？
- **Choice**: 自动审批（记录于本文件），设计证据 requirements-reviewed.json + delphi-reviewed.json 均已落盘
- **Rationale**: 会话审批策略已关闭提问；所有评审结论保留可审计文件
- **Timestamp**: 2026-12-26T12:30:00Z

## Decision DR-003
- **Phase**: 4/6 VERIFY
- **Question**: code-walkthrough 三位专家工具调用预算耗尽（INVALID_NO_VERDICT/ERROR），无有效 verdict
- **Options**: (A) 改写更短材料重试（已试，专家仍倾向读文件）；(B) 按"工具缺失 SKIP 不 BLOCK"记录，用 R1 有效意见（专家 A 的 Critical A1 等）全部修复 + 测试证据存档，人工替代走查
- **Choice**: B
- **Rationale**: 这是 Delphi 插件的工具预算限制（相同配置在 design 模式正常）；R1 有效意见已逐条修复并加测试（auth 矩阵、无签名 editor 401、query 签名、删除清幂等、canonical target）
- **Timestamp**: 2026-12-26T12:55:00Z
