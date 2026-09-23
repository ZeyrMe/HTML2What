# RFC-5201：Exporter capability matrix

状态：`in-progress`  | 父 PRD：[P5.2](../prd/p5-2-exporter-matrix.zh-CN.md)  | 替代边界：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-5101、RFC-3201

Story 拆分：[A/B/C 与测试计划](../stories/stories-5201-exporter-capability-matrix.zh-CN.md)

## 决策摘要

每个 exporter 对每个 Profile behavior 声明 `exact/approximate/unsupported`，并给出 fallback、信息损失和 fixture。能力声明是代码与文档的共同来源。

## 提案

- exact：目标格式可保持语义；approximate：保留可读意义但有声明损失；unsupported：使用全局保底并报警。
- capability 按 behavior 与必要 feature 细化，例如 table span、math block。
- CI 检查 registry 中每个行为在每个内置 exporter 都有条目。
- exporter 运行结果汇总实际触发的 approximate/unsupported。
- capability 变化纳入版本兼容评审。

## 备选方案

- 由 renderer 是否抛错隐式表示：拒绝，不可预览也不可文档化。
- 一份手写支持表：拒绝，容易漂移。

## 验收

- matrix 可生成文档和测试用例清单。
- 新 behavior 缺条目时构建失败。
- 每种降级都有最小 fixture。

## 开放问题

- approximate 是否需要细分为 lossy-structure 与 lossy-style；首版先用 details 描述。
