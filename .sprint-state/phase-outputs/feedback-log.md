# Feedback Log — sprint-20261226-56 (v2)

- Delphi design R1–R9：三位专家轮流指出 Critical（调度租约、业务日时区、删除墓碑、通知安全、link 编码绕过、抽考资格来源），逐轮闭环到设计 §8–§13；R8 两席有效 APPROVED；R9 工具预算耗尽 → DR-201。
- code-walkthrough R1：Critical C1 通知 check-then-act → 修复 claim-before-send；Major 租约 no-op 锁日 → 修复；markdown 注入 → 转义；其余列入 BACKLOG（DR-301）。
- 工具问题：delphi code-walkthrough 模式下专家调用仓库工具导致工具预算耗尽（INVALID_NO_VERDICT）；已记录并在实现中改用内联材料。
- 配置：`~/.config/xp-gate/.delphi-config.json` base_url 已在 sprint 1 修复（去掉重复 /v1）。
- 测试设计：固定 clock 2026-12-26T01:00Z（上海 09:00）；random=0 使抽样确定；scheduler_runs 同日只成功一次（清理租约模拟次日）。
- 口径：aggregateMinUsers=5（k≥5）；maxAnswersPerQuestionPerDay=3（第 4 次 429）；业务日=APP_TIMEZONE（默认 Asia/Shanghai）。
