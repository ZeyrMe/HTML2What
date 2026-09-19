# RFC-5202：CommonMark 与 GFM exporter

状态：`proposed`  | 父 PRD：[P5.2](../prd/p5-2-exporter-matrix.zh-CN.md)  | 依赖：RFC-5201

Story 拆分：[A/B/C 与测试计划](../stories/stories-5202-commonmark-gfm-exporters.zh-CN.md)

## 决策摘要

CommonMark 与 GFM 是两个 flavor，共享基础 renderer utilities，但 capability 和扩展语法独立声明。CommonMark 不偷偷输出 GFM table/task list/strikethrough。

## 提案

- CommonMark 以规范示例验证 parsing/escaping/list 行为。
- GFM 显式开启 table、task list、strikethrough、autolink 等支持。
- Profile 中超出方言能力的 math、footnote、callout 按 matrix 降级。
- 输出用参考 parser 回读做结构辅助校验，同时保留字符串 golden。
- shared utilities 不包含 flavor 条件链；差异通过策略对象注入。

## 验收

- CommonMark spec 相关语料通过目标版本。
- GFM 扩展各有正反例，CommonMark 不泄漏扩展。
- 同一 Profile 的两种输出差异与 capability matrix 一致。

## 开放问题

- 使用哪一个参考 parser 及其版本固定方式，需要结合依赖体积和测试用途决定。
