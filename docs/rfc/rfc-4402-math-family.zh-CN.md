# RFC-4402：数学语义家族迁移

状态：`deferred`  | 父 PRD：[P4.4](../prd/p4-4-rule-handler-migration.zh-CN.md)  | 依赖：RFC-4401（superseded）

Story 拆分：[A/B/C 与测试计划](../stories/stories-4402-math-family.zh-CN.md)

## 决策摘要

统一 KaTeX、MathJax 2/3、原生 MathML 和图片公式的证据读取，恢复为 math inline/block Profile 行为，并保留 exact/reconstructed/failed 来源。

## 提案

- recover 阶段优先读取可访问 TeX/MathML，避免 hidden removal 删除。
- 多份表示按明确优先级去重，不同时输出视觉 span 与语义公式。
- display/inline 由容器语义和明确标记判断，不只看 class 名。
- 无法恢复源码的图片公式保留 image，并记录 failed math recovery。
- exporter 不重新解析 KaTeX/MathJax DOM。

## 验收

- 每种引擎覆盖 inline/block、隐藏语义、重复表示和失败路径。
- 旧 Markdown 无未解释 diff，Profile math 字段通过 validator。
- 重复运行不产生重复公式。

## 开放问题

- 原生 MathML 是保留规范化 MathML 还是转换为 LaTeX；首版可用受限 MathML payload 加 exporter fallback。
