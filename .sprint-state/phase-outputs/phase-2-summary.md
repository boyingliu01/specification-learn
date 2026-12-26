# Phase 2/6 DESIGN — Summary (v5)

- 产出：docs/plans/2026-12-27-learn-service-v5-design.md（§1–§11，Delphi R1–R7 闭环，R7 3/3 APPROVED）、ADR-0005（待建）、specification.yaml（7 REQ / 7 AC / 3 DD）、slices-manifest.json（6 slices）、decisions.md、requirements-reviewed.json、delphi-reviewed.json。
- 关键契约：墓碑 403 优先；无 users 行 → learner；BOOTSTRAP_USERS env 引导 admin；min(DB,header)；draw 绑定 + feynman 不计 total + judgeable=0 invalid；learning_session 单活跃 + 服务端时钟；LLM 辅助默认 heuristic + 回退；60 题 bulk 种子。
