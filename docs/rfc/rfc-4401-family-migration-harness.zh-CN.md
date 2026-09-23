# RFC-4401：规则家族双轨迁移 harness

状态：`superseded`  | 父 PRD：[P4.4](../prd/p4-4-rule-handler-migration.zh-CN.md)  | 替代 RFC：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-4103、RFC-4303

Story 拆分：[A/B/C 与测试计划](../stories/stories-4401-family-migration-harness.zh-CN.md)

废弃说明：old/new 双跑、family switch 和 runtime rollback 只属于历史迁移期；RFC-6101 Story D 已删除 harness、diff、manifest 和 rollback material。永久契约与安全测试迁移到 RFC-6101 的新 golden/contract tests。

## 决策摘要

每个语义家族使用 old/new 双跑 harness，比较 DOM、Profile、diagnostics 和 Markdown 后再切换。切换单位是家族，不是全局大爆炸迁移。

## 提案

- fixture 标注所属家族、关键语义断言和允许差异。
- shadow mode 执行新 handler 但不影响生产结果，生成结构化 diff。
- 每个家族有 feature flag 仅用于迁移和快速回滚，完成后删除。
- 行为变化必须单独 RFC/fixture 解释，不混在机械迁移中。
- legacy 代码只有在新路径通过全量回归后删除。

## 备选方案

- 一次移动所有 extractor/rules：拒绝，无法定位回归。
- 只比较最终 Markdown：拒绝，会掩盖 Profile 和诊断错误。

## 验收

- harness 能区分结构、语义、诊断和纯序列化差异。
- flag 两条路径都通过相同 fixture runner。
- 删除旧实现前有零未解释 diff 报告。

## 开放问题

- shadow mode 的 CI 成本预算与抽样策略。
