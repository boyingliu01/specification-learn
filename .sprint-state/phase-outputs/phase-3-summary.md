# Phase 3/6 BUILD — Summary (v3)

- 新增：src/domain/report.ts（forgettingCurve/weaknesses/periodStats/weeklyTouch/attemptsPerActive/csvCell/toCsv）、src/services/report-service.ts（forgettingCurve/weaknesses/personalReport/orgReport + 范围校验）
- 扩展：repositories（FeynmanRepository.all）、app.ts（4 路由：/api/stats/forgetting-curve、/api/stats/weaknesses、/api/stats/report[json|csv]、/api/users/:user_id/report）与加固（attempts limit 读 config、latency_ms 整数 0–600000 校验）
- 测试：11 文件 92 tests 通过（新增 report.test.ts 15 例）；覆盖率 91.5%；tsc/eslint/build 通过
- 隐私口径：k=aggregateMinUsers(5) 服务端固定（参数忽略）；样本=distinct users；attemptsPerActiveUser users<5 → null+suppressed；CSV 公式注入转义+BOM+audit；deleted 用户排除；业务日过滤。
