# RFC-7301：Orchestrator policy shell 退役

状态：`implemented`  | 父 PRD：[P8.2](../prd/p8-2-orchestrator-policy-shell-retirement.zh-CN.md)  | 前置：RFC-6201、RFC-7101、RFC-7201

## 决策摘要

保留 `src/core/pipeline/orchestrator.ts` 的同步固定五阶段 `runOrchestrator` 作为唯一基础设施 runner；删除只在历史测试中使用的异步 policy wrapper。应用层的 source fallback、attempt retry 和 cancellation 继续由各自 canonical application contract 负责。

## 保留边界

保留并继续测试：

- `StagePort`、`OrchestratorPorts`、`OrchestratorResult`；
- `runOrchestrator` 的固定顺序、skip、状态记录和 observer 事件；
- `stage-state`、`stage-events` 及诊断映射；
- `OrchestratorAbortError`，因为 canonical application 仍以它表达协作式取消。

## 删除边界

删除以下 policy-only surface：

- `runOrchestratorWithPolicy`；
- `OrchestratorSource`、`OrchestratorPolicyOptions`；
- `resolvePipelineInput`、`executeStageWithPolicy`、`validateMaxRetries` 以及只服务于 wrapper 的 `throwIfAborted`；
- 仅验证上述 wrapper 的 fallback/retry integration tests 和重复的诊断 mapper 场景；
- 将 RFC-2202 Story C 的历史描述改为“已由 application policy 取代”，不把删除当作行为回归。

## 生产路径证明

`canonical-stage-execution.ts` 只调用 `runOrchestrator`。`extract.ts` 的取消错误只引用 `OrchestratorAbortError`，不依赖 policy wrapper。application 的 canonical async、attempt policy 与 source fallback contract 是删除后的唯一策略所有者。

## 验收契约

- `rg "runOrchestratorWithPolicy|OrchestratorPolicyOptions|OrchestratorSource" src/` 为零命中；
- `runOrchestrator` 的生产 importer 仍为 canonical stage execution；
- 固定 runner、observer、stage-state、canonical policy 和 source fallback 测试通过；
- Node/JSDOM、typecheck、build、lint、release check/drill、hard-fork full manifest 全部通过；
- 不改任何 golden 或公共入口。

## 回滚

只允许按 Story 批次 `git revert`。禁止通过 feature flag、旧 wrapper alias 或 dual-run 恢复第二套 policy 状态机。
