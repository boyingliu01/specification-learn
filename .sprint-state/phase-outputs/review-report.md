# Phase 4/6 VERIFY — Review Report (v5)

## 结果
- `vitest run`: 14 files, 121 tests passed；覆盖率 92.4%
- `tsc --noEmit` / `eslint` / `npm run build`: 通过

## 代码走查（delphi-review --mode code-walkthrough）
- 专家 B APPROVED；专家 C Critical S1：墓碑 bypass 未绑定 `:id == caller`（IDOR 删他人数据）→ 已修（selfPrefix 仅本人路径）+ 回归测试（crossDelete/crossRead 403）
- Major 评估：S2 删除口径（v4 已含 users/learning_session；assist_json 随 submission 删）、S3 bootstrap（文档说明 env 只读、上线移除）、S4 session/attempt 主体取身份（已按 request.identity）、S5 assist 渲染转义（API 只 JSON，文档说明）、S6 last-admin/last-invariant（BACKLOG）
- 修复：tombstone 自读/自删仅本人；测试 +2 断言

## 测试对齐（specification.yaml → test/*.ts）
| AC | 测试 | 状态 |
|---|---|---|
| AC-501 | test/users.test.ts（register 201/200/400/403；list/get/role/disable/enable/resolve） | PASS |
| AC-502 | test/users.test.ts（墓碑 403 account_deleted；disabled 403；min(db,header)；无行→learner；bootstrap admin 可用） | PASS |
| AC-503 | test/report.test.ts（sessions start/end/幂等/404/单活跃；learningMinutesPerWeek suppressed/numeric） | PASS |
| AC-504 | test/recheck-grading.test.ts（全流程 completed+exam_pass/重复 409；failed 不写 exam_pass；他人 404；judgeable=0 invalid；feynman 排除） | PASS |
| AC-505 | test/feynman.test.ts（assist heuristic 字段、status 不变、sanitize 截断、LLM 失败回退） | PASS |
| AC-506 | test/users.test.ts（bulk seed 60 draft、幂等、403） | PASS |
| AC-507 | test/users.test.ts + test/privacy.test.ts（墓碑/删除级联/users+learning_session、全表无明文） | PASS |

## DoD
1. 需求可追溯：spec 7 REQ / 7 AC 对测试
2. 测试先行：先写 users/recheck/feynman assist 测试，过程中出现 RED（身份解析、墓碑兼容、IDOR 等）并修复
3. 测试真的能失败：观察到 RED（disabled/墓碑/IDOR crossDelete、daily、seed 等）
4. 验证命令已运行：121 tests、tsc、eslint、build 通过
5. 门禁未降级：未用 --no-verify；未新增基线

## 浏览器验证
- SKIP（REST API 项目，无 UI）
