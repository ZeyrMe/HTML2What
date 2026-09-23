# RFC-5204：安全 HTML 与 Plain Text exporter

状态：`in-progress`  | 父 PRD：[P5.2](../prd/p5-2-exporter-matrix.zh-CN.md)  | 替代边界：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-5201

Story 拆分：[A/B/C 与测试计划](../stories/stories-5204-html-plain-exporters.zh-CN.md)

## 决策摘要

HTML exporter 从 Profile 重建受限语义 HTML，不回放源 DOM；Plain Text exporter 按结构生成可读文本，而不是对 HTML 简单 `textContent`。

## HTML 提案

- 元素与属性来自行为 registry 白名单。
- URL 再验证并正确 escaping；禁止 event/style/任意 class 穿透。
- 可选 data 属性只表达公开 Profile 语义。

## Plain Text 提案

- 标题、列表、引用、代码、表格和脚注明确分隔。
- 图片使用 alt/title fallback；链接可选择附加 URL。
- math 优先输出源码，未知结构输出可读子文本。

## 验收

- HTML 经过安全测试和 parser round-trip 结构检查。
- Plain Text 对全部 Profile kind 有稳定 golden。
- 两个 exporter 各自拥有 capability matrix 条目和 diagnostics。

## 开放问题

- 已决策：默认输出 `fragment`；显式 `document` 模式才允许把白名单 metadata claim 注入 `<head>`，fragment 模式请求 metadata 只报告 boundary diagnostic。
