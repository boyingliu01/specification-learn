# Decisions — sprint-20261226-13 (v4)

## Decision DR-601
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v4 设计 5 轮
- **Choice**: 闭环 Critical（反馈 published-only、user_id 会话、删除级联、resolve 顺序/审计、note 持久化、报告口径）后 R5 两席 APPROVED 进入 BUILD
- **Timestamp**: 2026-12-26T14:20:00Z

## Decision DR-602
- **Phase**: 4/6 VERIFY
- **Question**: 幂等 feedback submit 返回 201（契约写 200）→ 保持 201（测试断言 201），文档以 201 为准
- **Timestamp**: 2026-12-26T14:35:00Z

## Decision DR-603
- **Phase**: 4/6 VERIFY
- **Question**: code-walkthrough 剩余 Minor（resolve 审计 detail 字段、limit 上限等）
- **Choice**: 已修 Major（queue 分页、audit SQL 过滤、resolve 事务）；其余不阻塞
- **Timestamp**: 2026-12-26T14:35:00Z
