# Changelog

## [0.1.0] - 2026-12-26

### Added
- learn-service v1 后端 MVP（Node/TypeScript/Fastify/better-sqlite3）
- 题库 CRUD + 状态机（draft→review→published→retired）+ JSON 批量导入（白名单、仅 draft、≤200）
- 微考核：今日一题队列（must_know 优先不可跳过）、答题判分、解释/出处/相似题
- SM-2 记忆排期（阶梯 1/3/7/14/30/90，>6 次 ×1.5 封顶 365，ease clamp(1.3,3.0)，答错 3 天重推）
- 个人学习数据：progress / wrong-questions / memory；DELETE 用户数据级联 + 墓碑
- 基础统计：overview / dimensions / must-know / hardest（聚合 k≥3）
- 认证授权：网关 HMAC 签名（所有非公共路由 fail-closed）+ 角色矩阵 + 审计日志
- 幂等（Idempotency-Key）、每日同题作答上限（第 4 次 429）、延迟抽考最小 API
- 设计文档、ADR-0001、CONTEXT.md、specification.yaml

### Security
- learner 响应剥离 answer/explanation；跨用户访问返回 404；published 不可编辑；import 禁止 published

### Tests
- 38 个 vitest 用例（domain/auth/questions/practice/stats），覆盖率 92.5%
