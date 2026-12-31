# ADR-0001: 后端采用 Node.js + TypeScript + Fastify + SQLite

## 状态
已采纳（2026-12-26，sprint-20261226-93）

## 决策
v1 后端服务 `learn-service` 采用 **Node.js 22+ / TypeScript / Fastify / better-sqlite3**，
单进程 REST API；数据模型按 原内部方案文档 §4.3 落地；存储层抽象为 Repository 接口。

## 被否决的备选方案及理由
- **Rust + axum**（原内部方案文档 §4.2 的首选建议）：团队有 Rust 能力，但本项目 MVP 周期 6–8 周且
  需快速交付教学闭环；Node/TS 在本机与团队（Vue/钉钉集成经验）更易上手、迭代更快、
  测试生态（vitest/fastify inject）成熟。Rust 方案并非不可行，待 v2 性能/并发需要时再评估。
- **Go + Gin**：可行但团队前端栈（Vue/TS）复用度低，类型共享（question JSON schema）不便。
- **MySQL 5.6**（原内部方案文档 §4.2）：需要外部基础设施；SQLite 让 MVP 零依赖本地可跑，
  数据模型与 SQL 兼容 MySQL（使用标准 DDL），后续可平滑迁移（Repository 抽象）。
- **NestJS**：框架重、样板代码多，对 5 个模块的 MVP 是过度设计。

## 理由（为何值得记）
这是难以回退的技术选型（服务语言/框架/存储），影响后续所有模块开发与部署；
记录了被否决的 Rust/MySQL/NestJS 选项及理由，避免后来者反复重新评估。
