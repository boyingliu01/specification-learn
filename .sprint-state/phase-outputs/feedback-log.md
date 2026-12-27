# Feedback Log — sprint-20261227-67 (v6)

- Delphi design R1–R5：R1-R4 逐轮 Critical（merged 未拒绝、OAuth mock 无信任边界、union 复活、last-admin 不全、union history 缺失）→ 逐轮闭环到 §7–§8；R5 3/3 APPROVED 100%。
- code-walkthrough：A/C 提 Major（CSV 导出字段未逐字段转义、merge try/catch 吞异常、unionHistory 在事务外、register 复活、last-admin 自删）→ 全部修复并补回归测试；F2 截断标记/F4 专用计数器记入 BACKLOG。
- 测试设计：v6 测试用 makeApp 注入 config（dingtalkOauthEnabled）；v5 tombstone 测试按新契约更新（register 403）。
