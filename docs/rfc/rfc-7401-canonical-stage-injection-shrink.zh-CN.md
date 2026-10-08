# RFC-7401：Canonical stage injection 收缩

状态：`implemented`  | 父 PRD：[P8.3](../prd/p8-3-canonical-stage-injection-shrink.zh-CN.md)  | 前置：RFC-6201、RFC-7201、RFC-7301

## 决策摘要

`executeCanonicalStages` 直接调用五个 canonical stage factory；其依赖对象只保留可选的 `runStages` runner override。生产默认值是 `runOrchestrator`，stage factory 不再是 application 级扩展点。

## 删除面

- `CanonicalNormalizeStageFactory`、`CanonicalExportStageFactory`、`CanonicalFindStageFactory`、`CanonicalFilterStageFactory`、`CanonicalRecoverStageFactory`；
- `CanonicalStagePorts`；
- `createDefault*Stage` 别名；
- `CanonicalStageExecutionDeps` 中五个 factory 字段及其文档；
- 测试中五套 factory mock 和只为它们存在的类型导入。

## 保留面

- `executeCanonicalStages` 的 `StageHost`、`PipelineAttemptInput` 和 cover-image commit contract；
- 一个可选 runner override，仅用于验证 orchestrator 单次调用与错误传播；
- `runOrchestrator` 作为生产默认 runner；
- 五个 canonical factory 本身及其各自 stage contract 测试。

## 依赖方向

```text
application/canonical-stage-execution
  -> canonical stage factories + core/pipeline/runOrchestrator
```

不新增反向依赖、不暴露公共 API、不引入新的 adapter 或 alias。

## 验收契约

- 生产源码零命中五个 `Canonical*StageFactory` 类型名、`CanonicalStagePorts` 和 `createDefault*Stage`；
- canonical attempt 仍只调用 `executeCanonicalStages` 一次；
- 定向 contract 测试覆盖 runner 单次调用、成功后 commit、错误不 commit、真实 stage smoke；
- Node/JSDOM、typecheck、build、lint、release check/drill、hard-fork full manifest 全部通过；
- 不修改 golden 期望。

## 回滚

只允许按 Story 批次 `git revert`；不保留旧 factory injection alias 或 feature flag。
