# Phase 4/6 VERIFY — Review Report (v6)

## 结果
- `vitest run`: 16 files, 132 tests passed；覆盖率 92.7%
- `tsc --noEmit` / `eslint` / `npm run build`: 通过

## 代码走查（delphi-review --mode code-walkthrough）
- 专家 A/C 各列 Major：
  - F1 审计导出拼接字段未逐字段公式转义 → 修（逐行 csvCell：= + - @ \t \r 前置 '）
  - F2 导出 5000 行静默截断 → 记入 BACKLOG（提示 truncation 标记）；F4 限流按 audit 计数可被新 union 刷 → 记入 BACKLOG（专用计数器）；F6 async 批处理已有 100 上限、admin-only 已核
  - S1 merge 内 per-table try/catch 吞异常 → 修（去掉 try/catch，异常回滚事务）
  - S2 unionHistory.record 在事务外 → 修（移入事务内）
  - S3 register 未查 union_id_history（合并/删除后 union 可重注册复活）→ 修（register 先查 history → 403；删除 deleted.restore 复活分支；v5 测试更新为 403）
  - F5 last-admin 自删 → 修（assertCanDelete 覆盖 self；仅当 bootstrapUsers 含 admin 时允许自删）
- 回归测试 +2（导出公式转义、last-admin 自删/register 403）；全量 132 tests 通过

## 测试对齐（specification.yaml → test/*.ts）
| AC | 测试 | 状态 |
|---|---|---|
| AC-601 | test/v6.test.ts（last-admin 降级/禁用/合并/被删 409；stats） | PASS |
| AC-602 | test/v6.test.ts（recheck 5/24h 429；feedback 20/24h 429） | PASS |
| AC-603 | test/v6.test.ts + v6b（audit actor/target/from/to、export CSV+BOM+转义+audit.export、overview） | PASS |
| AC-604 | test/v6b.test.ts（oauth disabled 404；enabled auto-register 201/200/400/403/429；审计 union_key 无明文） | PASS |
| AC-605 | test/v6b.test.ts（merge 迁移 attempt、源 403 account_merged、union callback 403 无新行、400/404） | PASS |
| AC-606 | test/v6b.test.ts + users.test.ts（merged 403 account_merged；resolve 403） | PASS |
| AC-607 | test/v6b.test.ts（assist async 202→process done→assist_json；删除级联 assist_jobs） | PASS |

## DoD
1. 需求可追溯：spec 7 REQ / 7 AC 对测试
2. 测试先行：先写 v6 测试再修实现（RED：限流、audit filter、oauth、merge、assist async）
3. 测试真的能失败：观察到 RED（recheck 429、audit actor、merge 400、submission 400、export header 等）并修复
4. 验证命令已运行：132 tests、tsc、eslint、build 通过
5. 门禁未降级：未用 --no-verify；未新增基线

## 浏览器验证
- SKIP（REST API 项目，无 UI）
