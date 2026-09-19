# RFC-3102：文档 metadata、resources 与跨节点引用

状态：`proposed`  | 父 PRD：[P3.1](../prd/p3-1-profile-schema.zh-CN.md)  | 依赖：RFC-3101

Story 拆分：[A/B/C 与测试计划](../stories/stories-3102-document-resources-references.zh-CN.md)

## 决策摘要

文档级 metadata、外部资源和跨节点引用独立于内容树。内容节点用稳定 ID 引用资源、脚注定义和 provenance，避免复制与悬空关联。

## 提案

- `DocumentProfile` 固定包含 metadata、content、resources、diagnostics、provenance。
- resource 以 `resourceId` 标识，保存规范 URL、media type、alt/title 和来源，不下载二进制。
- footnote/citation 使用文档内 ID，定义与引用分离并验证唯一性。
- metadata 值携带来源与置信度；缺失与空字符串区分。
- ID 在单次 profile 内稳定，不承诺跨重新解析保持相同。

## 备选方案

- 在每个 image/link 节点复制资源信息：拒绝，去重和重写困难。
- 用 DOM id 作为公共 ID：拒绝，可能冲突、泄漏站点细节且不稳定。

## 验收

- 重复图片去重、脚注双向引用、metadata 多来源冲突均有测试。
- validator 能发现重复和悬空 ID。
- JSON 序列化无循环引用且顺序确定。

## 开放问题

- 是否把作者、发布时间等 metadata 建模为统一 claim 列表，还是保留常用强类型字段加扩展区。
