# RFC-5102：旧 Markdown 逻辑迁移到 Profile renderer

状态：`superseded`  | 父 PRD：[P5.1](../prd/p5-1-compatible-markdown.zh-CN.md)  | 替代 RFC：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-5101、RFC-4406

Story 拆分：[A/B/C 与测试计划](../stories/stories-5102-legacy-markdown-renderer.zh-CN.md)

## 决策摘要

把 P2 的 `LegacyMarkdownExporter` 从 normalized HTML 输入迁移为 Profile visitor，同时保留现有空白、转义、列表、链接和特殊结构输出。

> 历史决策：该兼容 renderer 已完成，但 legacy flavor 不再属于最终硬分叉产品；新 renderer/golden 由 RFC-6101 重新定义。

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

## 实施验收（2026-09-22）

- `src/node.ts` 与 `src/index.full.ts` 的 `markdown` / `separateMarkdown` 生产路径均经过 `canonicalize → validate → BUILT_IN_EXPORTER_REGISTRY`；旧 DOM/Turndown renderer 不再被生产入口调用。
- 209 个 `tests/fixtures/*.html` 均通过现有 Markdown golden 比对，未修改任何 `tests/expected/**` 文件，达到零未解释 diff。
- linkedom 与 `DOM=jsdom` 全量回归均通过：151 个测试文件、1287 个用例；Story C 专项集成和合同测试亦通过。
- `npm run typecheck`、`lint:types`、`lint:behaviors`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml` 与 `npm run build` 全部通过。
- RFC-5102 验收条件（golden 一致、Profile kind 有 renderer/fallback、renderer 包无 DOM 依赖）均已满足；后续兼容性变更须按 RFC-5103 的冻结流程执行。
