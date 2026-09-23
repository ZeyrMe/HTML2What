# RFC-5202：CommonMark 与 GFM exporter

状态：`in-progress`  | 父 PRD：[P5.2](../prd/p5-2-exporter-matrix.zh-CN.md)  | 替代边界：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-5201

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

- 首版不引入额外参考 parser；规范边界由独立 renderer、稳定 string golden、能力/降级汇总和全量回归门禁共同固定。若未来需要 parser round-trip，将另立 RFC 锁定依赖版本。
