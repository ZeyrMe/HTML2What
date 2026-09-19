# RFC-4203 Stories：Handler 调度与幂等

父 RFC：[RFC-4203](../rfc/rfc-4203-handler-scheduling-idempotency.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`standardizeElements` 顺序循环、footnote/callout 预处理。目标边界：`src/handlers/runtime/`。

## Story A：构建确定性 execution plan

交付：按 stage、依赖、rule specificity、stable ID 生成 plan，并提供解释记录。

测试：新增 `tests/unit/handler-plan.test.ts`，覆盖依赖优先、特异性、平局和导入顺序变化。

验收：recover 与 normalize 不交叉排序。

## Story B：实现 invocation key 与防重入

交付：基于 handler/rule/node/params hash 追踪执行；idempotent 可重跑，非幂等最多一次。

测试：新增 `tests/contract/handler-idempotency.test.ts`，覆盖重复匹配、节点替换、参数变化和双次 pipeline。

验收：不把状态挂到调用方 DOM；使用 context sidecar。

## Story C：实现失败隔离与保护标记清理

交付：节点级失败继续、结构不变量失败终止；保护状态在 normalize/validator 前清除。

测试：新增 `tests/integration/handler-failure-isolation.test.ts`，覆盖 recover failed、fatal invariant、保护节点与无标记泄漏。

验收：每次失败有 diagnostic/provenance，输出仍通过 validator。

