# Feedback Log — sprint-20261226-62 (v3)

- Delphi design R1–R5：R1–R3 指出 k 由调用方控制、高危题未按用户去重、latency 时长不可信、遗忘曲线 gap=0 桶、路由数不一致；R4 指出 attemptsPerActiveUser 无 k 门槛、CSV 公式注入、授权矩阵、topWrongQuestions 去重、limit=5 硬编码；R5 技术席 APPROVED（无 Critical 遗留），另两席工具预算耗尽 → DR-401。
- code-walkthrough：专家 A 指出 forgettingCurve 忽略 resolveRange error（静默跳过滤）、桶缺 attempts≥k、CSV 缺列；专家 C 指出 attemptsPerActive/k、删除口径、分桶业务日、k 硬编码。已修 F1/F2/F3/F4/S5 并补测试；其余记入 BACKLOG（DR-501）。
- 工具问题：delphi code-walkthrough 模式下专家读文件导致工具预算耗尽；后续以更短内联材料评审。
