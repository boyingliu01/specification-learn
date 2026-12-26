# Phase 2/6 DESIGN — Summary (v3)

- 范围（用户确认）：学习报告 + 遗忘曲线 + 薄弱点
- 产出：docs/plans/2026-12-26-learn-service-v3-design.md（§1–§8，含 Delphi R1–R5 闭环）、ADR-0003、requirements-reviewed.json、delphi-reviewed.json、specification.yaml（6 REQ / 6 AC / 3 DD）、slices-manifest.json（4 slices）、decisions.md
- 关键契约：k 固定服务端 aggregateMinUsers=5（参数忽略）；样本=distinct users；4 路由授权矩阵；无 minutesPerWeek（改 attemptsPerActiveUser + suppressed）；CSV 公式注入转义 + BOM + audit；from/to 默认 30 业务日、窗口≤400 天；业务日过滤；/api/stats/hardest 保留；加固 app.ts limit 读配置 + latency_ms 校验。
