# CONTEXT.md — 规范学习助手（Specification Learn）

## 定位（一句话）
把"每年考一次"换成"每天 1 分钟 + 偶尔被抽到一次"：学习闭环 + 记忆系统 + 轻量验证。
不是"又一个考试系统"。

## 四条设计原则
1. **学习 > 考试**：把规范送到员工面前并让他们记住，不是抓作弊。
2. **碎片化**：每天/每周 1–3 分钟。
3. **间隔重复**：SM-2 类算法在"快忘"时再遇一次。
4. **低摩擦、正反馈**：错了给解释，对了给进度；无排行榜羞辱、不扣分。

## 领域词汇（ubiquitous language）
| 术语 | 含义 |
|---|---|
| Question（题） | 题库中的一道题；type ∈ single/multi/truefalse/scenario/ordering/feynman |
| must_know | 来自规范「故障案例」的必考题；全员通过；进入记忆队列后不可跳过 |
| Dimension（主题） | 题目所属业务主题（审批流程/数据安全/发布流程…） |
| Attempt（答题记录） | 一次作答：user_id, question_id, correct, answer, latency_ms, source |
| source | 答题来源：micro（每日一练）/edgy recheck（延迟抽考）/feynman |
| MemoryState（记忆状态） | 每人每题的 SM-2 状态：ease, interval_days, due_at, streak, last_result |
| Micro-learning（微考核） | 每日 1 题推送 + 答题 + 解释 + 规范出处 |
| Recheck（延迟抽考） | 通过正式考试 N 月后随机抽 10–20% 的人，无预告推 3–5 题 |
| Feynman（费曼复述） | 用自己的话 3 句话/1 分钟复述一条规范，人工抽检 10% |
| 学习数据底座 | 个人进度/连续打卡/错题本/记忆强度；组织主题掌握度/遗忘曲线/高危知识点 |

## 范围（v1 MVP，依据 docs/01 §6）
1. 题库 CRUD + 管理（导入/审核/发布：draft→review→published→retired）
2. 微考核：推送/今日一题 + 答题 + 解释
3. SM-2 记忆排期 + 错题重推
4. 个人学习数据（进度/连续打卡/错题本/记忆强度）
5. 基础统计（答题量、正确率、主题分布、must_know 通过率、触达率）

## 非目标（v1 不做）
- 钉钉卡片真实推送（用可插拔 Notifier 接口，MVP 为本地/日志通道）
- 语音费曼、自动抽考调度、LLM 辅助命题
- 与惩罚/绩效挂钩
- 防作弊军备竞赛

## 技术决策（ADR 索引）
- ADR-0001：后端采用 Node.js + TypeScript + Fastify + SQLite（见 docs/adr/0001-...）
