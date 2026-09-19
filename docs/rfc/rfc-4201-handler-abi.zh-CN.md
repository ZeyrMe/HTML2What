# RFC-4201：Normalization handler ABI

状态：`proposed`  | 父 PRD：[P4.2](../prd/p4-2-handler-registry.zh-CN.md)  | 依赖：RFC-3202、RFC-3303

Story 拆分：[A/B/C 与测试计划](../stories/stories-4201-handler-abi.zh-CN.md)

## 决策摘要

handler 是引擎内已发布的 TypeScript 能力，声明 id、version、stage、输入证据、参数 schema、输出行为和副作用。远程规则只能引用它，不能提供实现。

## 提案

- stage 仅允许 recover/normalize；find/filter 使用各自契约。
- 节点和树操作只通过 `DomElement`/`DomAdapter` 窄接口，不接受具体 DOM 类或全局构造器。
- `applies` 必须只读且廉价；`run` 只修改传入工作子树或返回 Profile patch。
- result 包含 changed、status、diagnostics、provenance 和保护标记。
- params 经 handler 自己发布的 schema 验证。
- ABI 禁止访问 global fetch、storage、`chrome.*` 或 exporter。

## 备选方案

- 通用变换 DSL：拒绝，复杂语义难表达且调试成本高。
- 远程 JavaScript handler：拒绝，安全、MV3 和供应链不可接受。

## 验收

- 示例 recover/normalize handler 可脱离规则运行。
- 类型和 runtime 校验阻止错误阶段、非法参数和未知输出行为。
- handler 失败不破坏 context 基本不变量。

## 开放问题

- normalize handler 应返回 Profile nodes 还是只标注 DOM；由 canonicalizer 原型决定。
