# RFC-7401 Stories：Canonical stage injection 收缩

父 RFC：[RFC-7401](../rfc/rfc-7401-canonical-stage-injection-shrink.zh-CN.md)  | 顺序：A -> B -> C  | 状态：全部 `implemented`（仅删除测试注入层；未修改五阶段顺序、stage 算法、公共 API 或 golden）

## Story A：锁定窄 seam 与生产边界（`implemented`）

新增/改写 contract，证明 canonical stage execution 的生产 importer、唯一 runner call site、默认 runner 和五个 factory 的直接生产接线；记录删除清单，不修改行为基线。

验收：`rg`、Graph Assisted 和源码调用者一致；golden 零 diff。

## Story B：测试收缩（`implemented`）

删除五套 factory mock 与类型依赖，保留 runner 单次调用、commit ordering、error propagation、真实 pipeline smoke 和公共边界 fail-closed 测试。

验收：定向 contract tests、typecheck、lint 通过；测试不再要求生产代码暴露 factory injection。

## Story C：生产实现收口与独立验收（`implemented`）

从 `canonical-stage-execution.ts` 删除 factory injection 类型、默认别名和 `CanonicalStagePorts`，直接调用 canonical factories；同步更新索引和架构说明。

验收：Node/JSDOM 全量、build、release check/drill、全部 lint、hard-fork full manifest、`git diff --check` 通过。

## 禁止事项

- 不改变五阶段顺序、stage 算法或输出；
- 不删除唯一 runner seam 的职责测试；
- 不修改公共 API、Profile、exporter、source contract 或 golden；
- 不引入新的通用 workflow/adapter/rollback 结构。
