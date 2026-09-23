# RFC-4101：SourceDocument 中立表示

状态：`deferred`  | 父 PRD：[P4.1](../prd/p4-1-source-contract.zh-CN.md)  | 依赖：RFC-3103

Story 拆分：[A/B/C 与测试计划](../stories/stories-4101-source-document-contract.zh-CN.md)

## 决策摘要

DOM、站点 extractor 与 API adapter 统一产出 `SourceDocument`。它表示尚未 recover/filter/normalize 的可信边界，不允许直接包含 Markdown 或已伪装成 Profile 的数据。

## 提案

- 必需字段：working `DomDocument` port、effective URL、source kind、completeness、provenance。
- completeness 使用 complete/partial/unknown，并附可检查的缺失原因。
- API 数据通过受控 DOM builder 或 source-node model 转成工作文档，不拼接未消毒字符串。
- `SourceDocument` 拥有其 DOM；下游可修改，调用方和 adapter 不再共享引用。
- source 契约不包含权限请求、fetch 实现或浏览器 API。

## 备选方案

- API adapter 直接返回 Profile：拒绝，会绕过共同 recover/filter/normalize。
- 所有来源先变为 HTML 字符串：暂不采用，可能丢失结构和 provenance。

## 验收

- DOM、旧 extractor 和 API mock 可构造同一契约。
- 所有权、URL、completeness 和 provenance 有 runtime 校验。
- adapter 不能把 Markdown 标记为 source content。

## 开放问题

- source-node 中立模型是否优于 DOM；先以迁移实验验证，不在首版强制。
