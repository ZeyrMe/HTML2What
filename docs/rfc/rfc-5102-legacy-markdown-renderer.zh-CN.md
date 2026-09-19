# RFC-5102：旧 Markdown 逻辑迁移到 Profile renderer

状态：`proposed`  | 父 PRD：[P5.1](../prd/p5-1-compatible-markdown.zh-CN.md)  | 依赖：RFC-5101、RFC-4406

Story 拆分：[A/B/C 与测试计划](../stories/stories-5102-legacy-markdown-renderer.zh-CN.md)

## 决策摘要

把 P2 的 `LegacyMarkdownExporter` 从 normalized HTML 输入迁移为 Profile visitor，同时保留现有空白、转义、列表、链接和特殊结构输出。

## 提案

- renderer 对每个 Profile kind 使用 exhaustiveness check。
- whitespace policy、escaping 和 block separation 作为明确模块，不散落在节点 visitor。
- frontmatter 只读取 Profile metadata，不访问网页 head。
- math、footnote、callout 等行为通过 Profile 字段表达，不检查来源 class。
- unknown/fallback 由 capability policy 处理并产生 diagnostics。

## 迁移

HTML renderer 与 Profile renderer 双跑，逐 fixture 对比。发现 Profile 信息不足时修正上游行为表，不把 DOM 塞回 exporter。

## 验收

- 209 个 Markdown golden 字节级一致，或每个例外有批准的行为变更记录。
- 所有 Profile kind 有 renderer 或显式 fallback。
- renderer 包不依赖 DOM 实现。

## 开放问题

- 历史不规范但已被用户依赖的 Markdown 行为，哪些保留为 legacy flavor，哪些在新 flavor 修正。
