# Decisions — sprint-20261227-67 (v6)

## Decision DR-901
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v6 设计 5 轮
- **Choice**: 闭环 Critical（merged 拒绝、OAuth 信任边界、union 复活、last-admin 全路径、union history）后 R5 3/3 APPROVED 进入 BUILD
- **Timestamp**: 2026-12-27T11:50:00Z

## Decision DR-902
- **Phase**: 4/6 VERIFY
- **Question**: code-walkthrough 发现 merge try/catch、unionHistory 事务外、register 复活、last-admin 自删、CSV 导出字段转义
- **Choice**: 全部修复 + 回归测试；导出 5000 行截断标记、限流专用计数器入 BACKLOG
- **Timestamp**: 2026-12-27T12:30:00Z

## Decision DR-903
- **Phase**: 4/6 VERIFY
- **Question**: v5 契约「register 命中墓碑清墓碑可复活」与 v6「删除/合并 union 不可复活」冲突
- **Choice**: 以 v6 为准：register 对 merged/deleted union → 403；删除用户后不再可经 register 复活；bootstrap admin 存在时允许最后 admin 自删
- **Timestamp**: 2026-12-27T12:30:00Z
