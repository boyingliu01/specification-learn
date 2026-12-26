# Phase 3/6 BUILD — Summary (v2)

- 新增模块：src/notifier/{types,log-notifier,dingtalk,template}.ts、src/scheduler/scheduler.ts、src/services/{notification,feynman}-service.ts、src/http/link.ts、src/crypto.ts
- 扩展：config.ts（timezone/盐/random/limits/feynman/scheduler/recheck/dingtalk + businessDate/businessTime/businessWeek）、storage/db.ts（10 张新表）、repositories.ts（NotificationLog/UserPreference/Feynman/ExamPass/ExamDraw/RecheckSchedule/SchedulerRun + 墓碑 HMAC）、app.ts（通知/调度/抽考/费曼/题库审核/偏好/恢复/删除级联）
- 测试：10 文件 75 tests 通过；tsc/eslint/build 通过；覆盖率 90.2%
- 关键实现口径：aggregateMinUsers=5；maxAnswersPerQuestionPerDay=3；业务日 APP_TIMEZONE；墓碑 TOMBSTONE_SALT HMAC；notification_log partial unique sent；scheduler_runs 租约；link 段级白名单；费曼文字提交+人工抽检；exam_pass/exam_draw。
- 修正：v1 的 `today` 不返回 feynman 题；删除级联覆盖 v2 全部用户维度表；audit detail 递归假名化。
