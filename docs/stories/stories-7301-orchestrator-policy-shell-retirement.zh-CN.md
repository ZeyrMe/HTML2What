# RFC-7301 Stories：Orchestrator policy shell 退役

父 RFC：[RFC-7301](../rfc/rfc-7301-orchestrator-policy-shell-retirement.zh-CN.md)  | 顺序：A -> B -> C

## Story A：生产调用者与测试基线证据（`implemented`）

建立 fail-closed contract，证明 canonical production path 只使用 `runOrchestrator`，application policy 由 canonical async/attempt/source 模块承载；同时列出 policy-only 测试文件和保留的固定 runner/observer 测试。

验收：Graph Assisted 影响面与 `rg`/源码阅读一致；新增契约测试不修改 golden。

## Story B：策略测试迁移与文档边界（`implemented`）

删除或改写只依赖 `runOrchestratorWithPolicy` 的测试；保留固定 runner 的状态、observer、错误映射测试，并更新 RFC-2202/RFC-2203 的历史说明，使 application policy 成为唯一 source/retry/cancellation 所有者。

验收：定向测试、typecheck、lint 通过；不存在为保留旧 wrapper 而新增的适配代码。

## Story C：删除 policy wrapper 并完成独立验收（`implemented`）

从 `src/core/pipeline/orchestrator.ts` 删除 policy-only 类型、函数和辅助逻辑；保留 `runOrchestrator`、observer 与 `OrchestratorAbortError`。重新生成必要的 release drill 证据，但不更新 golden 期望。

验收：Node/JSDOM 全量、build、release check/drill、全部 lint、hard-fork full manifest、`git diff --check` 通过；生产源码零命中 policy wrapper 名称；提交 Conventional Commit。

## 禁止事项

- 不删除固定五阶段 runner 或 stage-state；
- 不把 application policy 搬回 core；
- 不修改公共 API、exporter、Profile、source contract 或 golden；
- 不保留兼容 alias、rollback flag、dual path 或迁移 harness。
