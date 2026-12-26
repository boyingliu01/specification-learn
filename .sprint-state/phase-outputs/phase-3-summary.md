# Phase 3/6 BUILD — Summary (v5)

- 新增：src/services/{user,session,recheck-grading,feynman-reviewer}-service.ts；storage/db.ts 新表 users、learning_session + feynman_submission.assist_json；repositories UserRepository/LearningSessionRepository；app.ts 路由：register/list/get/role/disable/enable/resolve、practice/sessions（start/end/list）、recheck/:id/attempts、feynman assist、seed?bulk=1。
- 身份解析：preHandler HMAC → effectiveRole（墓碑 403 account_deleted → disabled 403 account_disabled → users.role min headerRole → bootstrapUsers → learner）；删除用户级联 users/learning_session；自读/自删的墓碑用户走 learner 兼容空数据响应（v1-v4 测试保持通过）。
- 报告：learningMinutesPerWeek（个人数值；组织为 {value,suppressed} 按 k）。
- 种子：buildBulkSeed() 60 题（must_know 10、4 题型、draft）。
- 测试：14 文件 121 tests 通过（users 6、recheck-grading 5、feynman assist 1、report v5 1 + 原有）；覆盖率 92.4%；tsc/lint/build 通过。
