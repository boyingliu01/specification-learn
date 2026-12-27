# Phase 2/6 DESIGN — Summary (v6)

- 产出：docs/plans/2026-12-27-learn-service-v6-design.md（§1–§8，Delphi R1–R5 闭环，R5 3/3 APPROVED）、specification.yaml（7 REQ/7 AC/3 DD）、slices-manifest.json（7 slices）、decisions.md、requirements-reviewed.json、delphi-reviewed.json。
- 关键契约：union_id_history 墓碑阻止复活；merged→403；last-admin 四路径事务校验；recheck 5/24h、feedback 全局 20/24h；审计 SQL 过滤+CSV 导出+audit.export；OAuth callback 默认关闭+admin+限流+审计；merge 原地迁移；assist_jobs 异步。
