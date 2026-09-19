# RFC-3101：Profile node 闭集与嵌套约束

状态：`proposed`  | 父 PRD：[P3.1](../prd/p3-1-profile-schema.zh-CN.md)  | 依赖：RFC-2201

Story 拆分：[A/B/C 与测试计划](../stories/stories-3101-profile-node-algebra.zh-CN.md)

## 决策摘要

`ProfileNode` 使用判别联合而不是任意 HTML/mdast 节点。block 与 inline 分开，嵌套关系由类型和 runtime schema 同时约束。

## 初始闭集

- block：document、heading、paragraph、blockquote、list、listItem、codeBlock、mathBlock、table、figure、callout、thematicBreak、unknownBlock。
- inline：text、emphasis、strong、delete、codeInline、mathInline、link、image、break、footnoteRef、unknownInline。
- 节点只保留语义字段；DOM class/id/style/event handler 不进入公共模型。

## 备选方案

- 直接采用完整 mdast：拒绝作为核心真相；它不能完整表达资源、诊断和部分网页语义。
- 保留消毒后的 HTML：拒绝作为唯一模型；嵌套合法性和引用难验证。

## 兼容与演进

新增 kind 属于 schema 演进，必须先进入行为表并定义 exporter fallback。字段新增默认应可忽略；语义改变需要 schema 版本策略。

## 验收

- 所有初始 kind 有正反例与嵌套测试。
- TypeScript exhaustiveness check 覆盖 exporter switch。
- 当前代表性 corpus 可表达且正文无静默丢失。

## 开放问题

- definition list、details/summary 是否进入首版闭集，需 corpus 数量裁决。
