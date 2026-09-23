# RFC-3203：未知结构 fallback 与安全清理

状态：`deferred`  | 父 PRD：[P3.2](../prd/p3-2-canonicalization.zh-CN.md)  | 依赖：RFC-3202

Story 拆分：[A/B/C 与测试计划](../stories/stories-3203-defined-fallback-sanitization.zh-CN.md)

## 决策摘要

未知结构采用“保留可读内容优先”的 defined fallback：未知容器按 block/inline 上下文坍塌；只有经过严格白名单的 raw 片段才可保留。安全清理在进入 Profile 前完成。

## 提案

- unknown inline 默认提升其安全子内容；unknown block 默认形成 `unknownBlock` 或提升块子节点。
- script/style/template、事件属性、危险 URL 和不可见控制内容不允许穿透。
- 丢弃节点必须生成诊断，并区分安全原因与无法表达。
- raw HTML 不是普遍逃生口，仅对行为 registry 明确批准的情况开放。
- 深度和节点数设资源上限，超限时保留摘要并报错。

## 备选方案

- 所有未知 HTML 原样保留：拒绝，不是闭集且有安全风险。
- 所有未知节点删除：拒绝，正文丢失风险过高。

## 验收

- 恶意 URL、event handler、嵌套未知元素和超深 DOM 有安全测试。
- 未知容器内正文可读且 exporter 有稳定 fallback。
- sanitizer 不依赖输出方言。

## 开放问题

- SVG/MathML 的允许范围由数学 RFC 决定；默认不作为通用 raw 内容。
