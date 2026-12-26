# Phase 2/6 DESIGN — Summary (v2)

- 产出：docs/plans/2026-12-26-learn-service-v2-design.md（§1–§13，含 Delphi 9 轮闭环的最终契约）、ADR-0002、requirements-reviewed.json、delphi-reviewed.json（APPROVED 记录，DR-201）、specification.yaml（8 REQ / 8 AC / 4 DD）、slices-manifest.json（8 slices）、decisions.md（DR-201/DR-202）。
- 重要阈值：maxAnswersPerQuestionPerDay=3（第 4 次 429）、aggregateMinUsers=5（k≥5）。
- 关键契约：业务日 APP_TIMEZONE；墓碑 TOMBSTONE_SALT；通知 partial unique sent；scheduler 租约；link 段级白名单；费曼文字提交+人工抽检；exam_pass/exam_draw 抽考。
