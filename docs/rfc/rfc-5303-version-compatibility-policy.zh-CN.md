# RFC-5303：SemVer、Profile 与 handler ABI 兼容策略

状态：`proposed`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 依赖：RFC-5301、RFC-4201

Story 拆分：[A/B/C 与测试计划](../stories/stories-5303-version-compatibility-policy.zh-CN.md)

## 决策摘要

包版本使用 SemVer；Profile schema 和 handler ABI 有独立版本字段及兼容表。公共 API、默认输出和外部规则兼容范围都纳入破坏性变更判断。

## 提案

- 删除/重解释 Profile kind 或字段、改变公共错误 code、移除 export 属于 breaking。
- 新增可忽略字段或新 exporter 通常为 minor，但必须提供 fallback。
- handler version 变化由 rule compiler 检查；不兼容规则包在加载前拒绝。
- legacy Markdown 默认变化按 RFC-5103 例外流程审查。
- 每个 release 发布兼容矩阵：package、profile schema、handler ABI、rule compiler。

## 备选方案

- 只看 TypeScript API 决定 SemVer：拒绝，输出行为与规则 ABI 同样是产品契约。
- 所有内部 schema 都跟包版本相同：拒绝，无法精确表达兼容。

## 验收

- 典型变更案例有版本决策测试表。
- 规则包和序列化 Profile 可在加载前判断兼容。
- migration guide 模板覆盖 major 升级。

## 开放问题

- 是否承诺跨 minor 读取旧 Profile 序列化数据；需要确定持久化使用场景。
