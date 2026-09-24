# RFC-5101：Exporter 配置、结果与诊断契约

状态：`deferred`  | 父 PRD：[P5.1](../prd/p5-1-compatible-markdown.zh-CN.md)（`superseded`） | 新边界：[RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)  | 依赖：RFC-3103、RFC-3303

Story 拆分：[A/B/C 与测试计划](../stories/stories-5101-exporter-contract.zh-CN.md)

## 决策摘要

> 状态说明：旧兼容 Markdown 产品目标已被硬分叉废弃。本 RFC 的纯 exporter port、结构化结果和诊断设计可作为历史基础，但尚未按 RFC-6201 的 `ValidatedDocumentProfile` / exporter capability contract 完成重新验收；不得将历史实现记录解释为当前 RFC 已完成。

正式 exporter port 只接受已验证 `DocumentProfile` 与格式配置，返回 output、mediaType、diagnostics 和 capability summary。无效 Profile 在边界失败，不由 renderer 猜测修复。

## 提案

- `format` 选择注册的内置 exporter，不接受远程代码。
- 通用配置仅包含资源 URL、frontmatter 和失败策略；方言选项使用格式命名空间。
- 结果区分成功、有损成功和失败。
- exporter diagnostics 使用 RFC-3301 catalog，并引用 Profile path。
- exporter 是纯转换：不访问 DOM、网络、规则、source 或 handler registry。

## 备选方案

- 每种格式自定义完全不同 API：拒绝，宿主无法统一预览和错误处理。
- 直接返回 string：拒绝，丢失 media type 与降级信息。

## 验收

- in-memory Profile 可在 Node 无 DOM 环境导出。
- invalid Profile、unsupported behavior 和配置错误有稳定结果。
- 静态依赖检查阻止反向导入。

## 开放问题

- string 与 byte output 是否共用接口；首批文本 exporter 可先限定 string。
