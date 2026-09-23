# RFC-3302：文档与节点 provenance

状态：`deferred`  | 父 PRD：[P3.3](../prd/p3-3-diagnostics-provenance.zh-CN.md)  | 依赖：RFC-3102、RFC-3301

Story 拆分：[A/B/C 与测试计划](../stories/stories-3302-provenance-model.zh-CN.md)

## 决策摘要

provenance 是结构化数据谱系，不是日志。Profile 节点和 metadata claim 可引用 provenance 条目，说明 source、stage、rule、handler 与原始位置。

## 提案

- provenance entry 使用稳定 ID，节点只存引用，减少重复。
- source 区分 DOM、API、extractor、rule、fallback。
- selector/node path 仅作诊断提示，不承诺可重新定位；敏感值默认截断。
- 多来源合并保留全部 evidence，并标记最终采用者。
- exporter 可读取 provenance 生成诊断，但不能用站点来源改变语义映射。

## 备选方案

- 每个节点保存完整处理历史：拒绝，体积和隐私成本过高。
- 完全不保存来源：拒绝，无法解释恢复质量和规则效果。

## 验收

- metadata 冲突、API/DOM fallback 和 handler 重建有端到端 provenance。
- 悬空 provenance reference 被 validator 拒绝。
- 默认输出不包含完整原文或认证信息。

## 开放问题

- 是否提供 `provenance: 'none'|'summary'|'full'` 级别，以及每级的兼容承诺。
