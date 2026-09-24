# RFC-4405：脚注、旁注与 callout 家族迁移

状态：`deferred`  | 父 PRD：[P4.4](../prd/p4-4-rule-handler-migration.zh-CN.md)  | 依赖：RFC-4401（superseded）

Story 拆分：[A/B/C 与测试计划](../stories/stories-4405-footnote-callout-family.zh-CN.md)

## 决策摘要

过滤前恢复隐藏/正文外脚注和常见 callout，再规范为统一 Profile 引用与 callout kind。视觉 class 只作为证据，不作为最终语义。

## 提案

- footnote ref/definition 建立稳定 ID、顺序和双向关系，正文外定义作为 related root 收集。
- CSS sidenote/hidden footnote 在 hidden removal 前保护。
- GitHub、Bootstrap、Obsidian callout 映射到统一 type/title/content。
- 未知 callout type 降级为 note 或 blockquote，并保留诊断。
- backref 的显示符号由 exporter 决定，不存为正文文本。

## 验收

- 多引用、缺失定义、重复 ID、隐藏脚注和正文外脚注均覆盖。
- 三类 callout 和未知类型有 Profile/exporter fallback 测试。
- 过滤后引用不悬空，旧 Markdown 差异有明确说明。

## 开放问题

- 旁注与脚注是否共享一个 behavior，需依据目标 exporter 能力矩阵决定。
