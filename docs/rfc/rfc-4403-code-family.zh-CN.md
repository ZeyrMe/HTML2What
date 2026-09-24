# RFC-4403：代码块语义家族迁移

状态：`deferred`  | 父 PRD：[P4.4](../prd/p4-4-rule-handler-migration.zh-CN.md)  | 依赖：RFC-4401（superseded）

Story 拆分：[A/B/C 与测试计划](../stories/stories-4403-code-family.zh-CN.md)

## 决策摘要

统一原生 pre/code、Prism、highlight.js 和带行号容器，产出代码文本、language、caption 和必要 metadata；视觉 token span 不进入 Profile。

## 提案

- recover 在 class 被清除前提取语言和行号证据。
- 代码文本以 DOM text semantics 为准，避免 token span 重复拼接。
- 行号作为展示噪声移除；只有真实源码行号元数据才保留。
- language 规范化到稳定标识，同时保留原始别名 provenance。
- 复制按钮、toolbar、执行结果按规则区分，不并入代码。

## 验收

- Prism/highlight.js/纯 pre/行号插件/嵌套 span 均有 fixture。
- 空白、尾换行和特殊字符与旧 Markdown 兼容。
- language 缺失时不猜测为错误语言。

## 开放问题

- 是否引入独立语言别名表，以及其版本属于 handler 还是 Profile。
