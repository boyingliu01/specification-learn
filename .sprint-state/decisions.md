# Decisions — sprint-20261227-71 (v7)

## Decision DR-1001
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v7 设计 R1–R6（Critical：浏览器认证模型缺失、静态托管穿越、网关剥离注入未声明、storage 矛盾、验签与回环耦合）
- **Choice**: 逐轮闭环至 §6–§8；R6 3/3 APPROVED 进入 BUILD
- **Timestamp**: 2026-12-27T22:40:00Z

## Decision DR-1002
- **Phase**: 2/6 DESIGN
- **Question**: 浏览器认证
- **Choice**: SPA 不做登录/令牌；网关剥离+重签身份头；生产缺 GATEWAY_SECRET fail-fast；#/login 仅 DEV；sessionStorage 仅导航状态
- **Timestamp**: 2026-12-27T22:40:00Z

## Decision DR-1003
- **Phase**: 4/6 VERIFY
- **Question**: 无 GATEWAY_SECRET 时头可伪造 admin
- **Choice**: 非 public 路由无 secret 一律 401 fail-closed（覆盖开发模式直接暴露的风险）
- **Timestamp**: 2026-12-27T22:52:00Z

## Decision DR-1004
- **Phase**: 4/6 VERIFY
- **Question**: Recheck 页需要 learner 可读题面（当前 GET /api/questions/:id 仅 admin/editor）
- **Choice**: 记入 BACKLOG：新增 GET /api/recheck/:id/questions [本人] 返回剥离 answer 的题面；本 sprint 不做
- **Timestamp**: 2026-12-27T22:52:00Z
