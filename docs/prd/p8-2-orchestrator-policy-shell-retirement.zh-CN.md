# P8.2 Orchestrator policy shell 退役

状态：`implemented`  | 依赖：P6.1、P7.1、P8.1  | RFC：[RFC-7301](../rfc/rfc-7301-orchestrator-policy-shell-retirement.zh-CN.md)

## 背景

Graph Assisted 在 `f0c167e` 后重建。图与源码交叉核对显示：

- `src/core/pipeline/orchestrator.ts` 的 `runOrchestrator` 仍由 canonical application 生产路径调用，属于基础设施管线，不能删除；
- 同文件的 `runOrchestratorWithPolicy`、`OrchestratorSource`、`OrchestratorPolicyOptions`、`executeStageWithPolicy` 与 `resolvePipelineInput` 没有生产调用者，调用者只存在于历史 policy/fallback 测试；
- source fallback、attempt retry、AbortSignal 和 canonical async 组合已由 `src/application/canonical-async-extraction.ts`、`src/application/canonical-attempt-policy.ts`、`src/sources/fallback-policy.ts` 分别承担；
- 因此 policy wrapper 是历史兼容状态机，不是新引擎的基础能力。继续保留它会制造第二套 retry/fallback 语义和额外测试维护面。

## 目标

删除未被生产使用的 policy wrapper 及其专属测试/文档残留，保持唯一固定五阶段 runner 和现役 application policy 不变。

## 非目标

- 不删除或重写 `runOrchestrator`、`StagePort`、`OrchestratorPorts`、`StageObserver`、stage-state 或 stage-events；
- 不改变 canonical extraction 的 async/retry/fallback 行为；
- 不修改公共 API、Profile、exporter、source contract 或 golden；
- 不引入新的通用 workflow engine、compat alias、dual path、rollback flag 或迁移 harness。

## 完成条件

1. 生产 `src/` 不再包含 `runOrchestratorWithPolicy` 及其 policy-only 类型/辅助函数；固定 runner 仍是 canonical stage 的唯一执行器。
2. policy-only integration/unit tests 被删除或改写为 application policy contract；固定 runner、observer、stage-state 和 canonical policy 测试继续保留。
3. Node/JSDOM 全量测试、typecheck、build、lint、release check/drill 和 hard-fork golden 全部通过，golden 零 diff。
4. 文档清楚区分基础设施 runner 与已退役的历史 policy wrapper；RFC-2202 的状态机历史不再被描述为现役第二套 fallback 实现。
5. 删除范围可由 `git revert` 回滚；不保留运行时开关。

## 退出判断

P8.2 只有在源码、测试、Graph Assisted 影响面和文档四者一致后才标记 `implemented`。Graph 结果只用于缩小范围，最终判断以实际调用者和测试为准。
