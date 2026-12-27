# Phase 2/6 DESIGN — Summary (v7)

- 产出：docs/plans/2026-12-27-learn-service-v7-design.md（§1–§8，Delphi R1–R6 闭环，R6 3/3 APPROVED 100%）、specification.yaml（6 REQ/6 AC/3 DD）、slices-manifest.json（6 slices）、decisions.md、requirements-reviewed.json、delphi-reviewed.json。
- 关键契约：网关唯一身份来源（剥离+重签）；生产缺 GATEWAY_SECRET fail-fast；#/login 仅 DEV；sessionStorage 单一身份存储；静态托管 PUBLIC 仅 GET / 与 /assets/*；路径规范化/realpath/穿越 404/非 GET 405（仅静态）；nosniff+CSP；/api/admin/dashboard。
