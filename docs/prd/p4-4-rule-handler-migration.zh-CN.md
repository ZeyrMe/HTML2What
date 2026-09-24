# P4.4 官方规则与 handler 家族迁移

状态：`deferred`  | 依赖：P4.1、P4.3（均未按新边界验收）  | 类型：行为迁移

子 RFC：[RFC-4401](../rfc/rfc-4401-family-migration-harness.zh-CN.md)、[RFC-4402](../rfc/rfc-4402-math-family.zh-CN.md)、[RFC-4403](../rfc/rfc-4403-code-family.zh-CN.md)、[RFC-4404](../rfc/rfc-4404-media-family.zh-CN.md)、[RFC-4405](../rfc/rfc-4405-footnote-callout-family.zh-CN.md)、[RFC-4406](../rfc/rfc-4406-platform-extractor-migration.zh-CN.md)

> 2026-09-24 状态说明：旧 family migration harness/dual-run 目标已废弃；数学、代码、媒体、脚注等能力继续保留为可迁移实现，但必须在 RFC-6201 的 Profile/Source/Exporter contract 完成后逐家族重建 canonical/golden/security 证据。

## 目标

把 Defuddle 现有站点 extractor、过滤数据和规范化代码迁移到引擎内部的 `rules/` 与 `handlers/`，形成规则与代码的原子配对，同时保持已有页面行为可回归。

## 迁移顺序

1. 数学：KaTeX、MathJax 2/3、MathML、图片公式。
2. 代码：Prism、highlight.js、行号和语言推断。
3. 图片：lazy loading、`picture/srcset`、`noscript`。
4. 脚注、旁注和正文外脚注区。
5. callout：GitHub、Bootstrap、Obsidian。
6. 平台与站点 extractor/API adapter。

每个家族都必须同时迁移：声明式匹配、handler、golden、失败诊断和兼容说明。不能只搬 selector 而让代码继续藏在旧 orchestrator 中。

## 验收标准

- 迁移家族的规则和 handler 通过编译绑定检查。
- 相关 fixture 的 Profile 与 Markdown golden 无未解释差异。
- 新增一个同家族站点只需添加规则数据或复用 handler，不修改扩展代码。
- 规则运行时不包含按站点散落的 pipeline 分支。

## 风险

一次迁移过多会把结构重构和行为修正混在一起。每个家族单独提交、单独更新 golden，并保留旧实现对照直到回归通过。
