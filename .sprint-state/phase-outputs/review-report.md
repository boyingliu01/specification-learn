# Phase 4/6 VERIFY — Review Report (v2)

## 结果
- `vitest run`: 10 files, 77 tests passed；覆盖率 90.2%（statements）
- `tsc --noEmit` / `eslint` / `npm run build`: 通过

## 代码走查（delphi-review --mode code-walkthrough）
- 三位专家有效结果：Critical C1（通知 check-then-act 竞态）、Major（租约 no-op 锁日、无租约续期、markdown 注入、删除授权、recheck schedule 终态、authorization 负向测试）
- 修复：通知改为 claim-before-send（partial unique 覆盖 pending/sent，先插 pending 再 fetch，失败回滚）； scheduler 无操作（sent=0&&failed=0）释放租约避免锁日；DingTalk markdown 转义 `[]()<>`；测试新增 no-op 重跑与并发发送；删除自本人或 admin（selfOrAdmin）；recheck_schedule executed 标记；删除级联已覆盖 v2 表
- 剩余 Major 记入 BACKLOG：租约续期/心跳、recheck schedule 终态、markdown 全量转义策略、幂等中间件用于 admin 写、审计 detail 非 user_id PII（hash 不可逆）（DR-301）

## 测试对齐（specification.yaml → test/*.ts）
| AC | 测试 | 状态 |
|---|---|---|
| AC-201 | test/notifier.test.ts（模板不含答案、DingTalk payload/重试、LogNotifier） | PASS |
| AC-202 | test/notification.test.ts（admin、link 非法 400、push_enabled/quiet/weekly/已发送、删除用户跳过） | PASS |
| AC-203 | test/notification.test.ts（runDaily 仅到点启用用户、重复 skipped、no-op 不锁日、runDue） | PASS |
| AC-204 | test/notification.test.ts（eligible、ratio clamp、draw 幂等、max 2 次、通知失败 invalid 重抽） | PASS |
| AC-205 | test/feynman.test.ts（题型/字数/每日 3 次/抽样/抽检/统计/非本人 404） | PASS |
| AC-206 | test/question-review.test.ts（review/publish/retire 状态机、pending、403/409） | PASS |
| AC-207 | test/privacy.test.ts（DELETE 全表无明文、墓碑 HMAC、audit detail 假名化、restore、队列空/统计排除） | PASS |
| AC-208 | test/notification.test.ts（偏好读写、跨用户 404、格式校验） | PASS |

## DoD
1. 需求可追溯：specification.yaml 8 REQ / 8 AC 与测试文件对应
2. 测试先行：先写 notifier/notification/feynman/privacy 测试，实现中修复 RED
3. 测试真的能失败：观察到 6 个 RED（config salt、stats k=5、schedule active、daily no-op、DingTalk escaping、draw count）
4. 验证命令已运行：vitest 77、tsc、eslint、build 均通过
5. 门禁未降级：未使用 --no-verify；未新增基线额度
6. 镜像同步：不适用

## 浏览器验证
- SKIP（REST API 项目，无 UI）
