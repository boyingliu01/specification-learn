# Decisions — sprint-20261226-32 (v5)

## Decision DR-701
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v5 设计 7 轮 Critical（身份提权链、bootstrap、墓碑拒绝、legacy 分支）
- **Choice**: 逐轮闭环至 §7–§11；R7 3/3 APPROVED 进入 BUILD
- **Timestamp**: 2026-12-27T00:40:00Z

## Decision DR-702
- **Phase**: 2/6 DESIGN
- **Question**: 测试兼容 header admin/editor
- **Choice**: AppConfig.bootstrapUsers（测试 helper 注入）；无 users 行非 bootstrap → learner
- **Timestamp**: 2026-12-27T00:40:00Z

## Decision DR-703
- **Phase**: 4/6 VERIFY
- **Question**: 墓碑用户的自读/自删（v1-v4 测试断言：删除后 /api/practice/today 空队列、重复 DELETE 204）
- **Choice**: 墓碑 403 优先，但仅本人 GET /api/users/:id/* 与 GET /api/practice/today、本人 DELETE /api/users/:id/data 放行 learner 空数据；他人路径仍 403
- **Timestamp**: 2026-12-27T00:56:00Z

## Decision DR-704
- **Phase**: 4/6 VERIFY
- **Question**: 走查剩余 Major（S2-S6：last-admin、last-admin lockout、attempts 限流、LLM 渲染转义、bootstrap 撤销）
- **Choice**: 修复 Critical（S1 IDOR）；其余记入 BACKLOG
- **Timestamp**: 2026-12-27T00:56:00Z
