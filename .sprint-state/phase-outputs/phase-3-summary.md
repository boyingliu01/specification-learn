# Phase 3/6 BUILD — Summary (v4)

- 新增：src/services/feedback-service.ts、src/seed.ts、scripts/seed-questions.mjs；storage/db.ts 新表 question_feedback（+ partial unique / indexes）；repositories.ts FeedbackRepository + FeynmanRepository.all；app.ts 路由（feedback 提交/队列/resolve、seed、audit filter）+ 级联（用户删除删反馈、题目硬删删反馈）、report.read 审计。
- 报告健壮性：attemptLite 白名单 status='published'；forgettingCurve gap=businessDate 差 + 稳定排序；weekly touchRate 与 mustKnow passRate/coverageRate suppressed（k）；weaknesses limit maxWeaknessLimit=50；personalReport 不套 k；admin 跨用户读写 report.read 审计。
- 测试：12 文件 106 tests 通过（新增 feedback.test.ts 7 例 + report v4 4 例 + privacy 枚举加 question_feedback）；覆盖率 91.2%；tsc/eslint/build 通过。
