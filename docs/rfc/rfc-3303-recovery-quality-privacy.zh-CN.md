# RFC-3303：恢复质量、聚合与隐私预算

状态：`deferred`  | 父 PRD：[P3.3](../prd/p3-3-diagnostics-provenance.zh-CN.md)  | 依赖：RFC-3302

Story 拆分：[A/B/C 与测试计划](../stories/stories-3303-recovery-quality-privacy.zh-CN.md)

## 决策摘要

`exact/reconstructed/failed` 描述一次语义恢复尝试；文档级质量由可解释聚合产生。诊断和 provenance 受明确的文本长度、节点数量和敏感字段预算限制。

## 提案

- exact：直接读取可信语义；reconstructed：由多个证据确定性恢复；failed：目标语义存在但恢复失败。
- “未尝试/不适用”不伪装为 exact，使用 absence 表达。
- 聚合按 behavior/handler/stage 计数，不用单一百分数掩盖关键内容失败。
- error 或 failed 不自动阻止导出；Profile/ exporter policy 决定是否终止。
- 默认 details 文本截断、总条目限额和 URL 凭据清理。

## 备选方案

- 为每个节点给模糊 0–1 置信度：首版拒绝，难校准且不利于稳定验收。
- 完整记录所有 DOM 快照：拒绝，体积和隐私不可控。

## 验收

- math、code、image、footnote 各覆盖三种状态。
- 聚合结果可从原始条目重算且顺序稳定。
- 超过预算时有截断诊断，不静默丢记录。

## 开放问题

- 后续是否为 find confidence 建立独立、可校准的评分模型；不复用 recovery status。
