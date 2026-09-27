# RFC-2202 Stories：Orchestrator、重试与回退状态机

父 RFC：[RFC-2202](../rfc/rfc-2202-orchestrator-state-machine.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`parseInternal` 的 profileStep、async extractor 路径和 schema fallback。目标边界：`src/core/pipeline/` 只编排 ports，不含站点判断。

## Story A：实现纯状态转换器

交付：新增 `stage-state.ts`，定义 pending/running/succeeded/skipped/failed、attempt ID 和合法转换表；纯函数实现。

测试：新增 `tests/unit/stage-state.test.ts`，覆盖全部合法/非法转换、重复完成和 attempt 隔离。

验收：无 DOM、clock、logger 依赖。

## Story B：实现固定五阶段 orchestrator

交付：新增 `orchestrator.ts`，依次调用注入的 stage ports，并让 `parseInternal` 通过兼容 adapter 使用它。

测试：新增 `tests/unit/orchestrator.test.ts`，用 spies 断言顺序、skip 和单次调用；`tests/debug.test.ts` 与 fixture 全量零 diff。

验收：orchestrator 不导入 `elements/*`、`removals/*`、extractor 或 markdown 实现。

## Story C：加入回退、重试与取消（历史，已被 RFC-7301 退役）

交付：把 schema fallback/async source fallback 表达为显式 policy，加入 attempt 与 AbortSignal；阶段不得自行重跑管线。

测试：新增 `tests/integration/pipeline-fallback.test.ts`，覆盖 source 失败回 DOM、schema fallback、取消和 retry 上限；复用 `tests/schema-fallback.test.ts`。

验收：每次回退从指定阶段开始，不重复 recover/filter 已完成结果。

历史说明（RFC-7301）：本 Story 交付的 orchestrator policy wrapper（`runOrchestratorWithPolicy` 及其 policy-only 类型/辅助函数）没有生产调用者，已由 [RFC-7301](../rfc/rfc-7301-orchestrator-policy-shell-retirement.zh-CN.md) 删除；`tests/integration/pipeline-fallback.test.ts` 一并退役。source fallback、attempt retry 和取消的现役唯一所有者是 application policy contract（`src/application/canonical-async-extraction.ts`、`src/application/canonical-attempt-policy.ts`、`src/sources/fallback-policy.ts`）。固定五阶段 `runOrchestrator` 保留为唯一基础设施 runner。

