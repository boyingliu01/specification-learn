# Decisions — sprint-20261227-71 (v7)

## Decision DR-1001
- **Phase**: 2/6 DESIGN
- **Question**: Delphi v7 设计（R1-R3 工具耗尽；R2 S1/S2 Critical 浏览器认证/静态穿越；R4 A1/C1/S1 身份自证、storage 矛盾、验签与回环耦合；R5 澄清；R6 3/3 APPROVED）
- **Choice**: 逐轮闭环至 §6–§8；R6 3/3 APPROVED 进入 BUILD
- **Timestamp**: 2026-12-27T22:40:00Z

## Decision DR-1002
- **Phase**: 2/6 DESIGN
- **Question**: 浏览器认证方案
- **Choice**: SPA 不做令牌签发；依赖网关剥离+重签身份头；生产 GATEWAY_SECRET fail-fast；#/login 仅 DEV；sessionStorage 仅导航状态
- **Timestamp**: 2026-12-27T22:40:00Z
