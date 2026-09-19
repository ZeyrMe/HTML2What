# RFC-2203 Stories：阶段错误、计时与 debug 事件

父 RFC：[RFC-2203](../rfc/rfc-2203-stage-observability.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`profileStep`、`DebugInfo`、`DebugRemoval`、`logDebug`。目标边界：事件合同在 `src/core/pipeline/`，聚合在 `src/diagnostics/`。

## Story A：定义 stage event 与错误归一化

交付：新增 start/success/skip/failure/fallback 事件和 `StageError` mapper；message 与稳定 code 分离。

测试：新增 `tests/unit/stage-events.test.ts`，覆盖事件 schema、cause 保留、recoverable 映射和稳定序列化。

验收：事件不携带 DOM 节点或全文。

## Story B：注入 clock 与 listener

交付：orchestrator 通过 port 获取单调时钟并发布事件；listener 失败被隔离，timings 由 aggregator 生成。

测试：新增 `tests/unit/stage-observer.test.ts`，使用 fake clock 验证 duration、顺序及 listener 异常不改变结果。

验收：关闭观察时无 console 副作用；profile 结果与旧字段兼容。

## Story C：迁移 debug removals 并加隐私门禁

交付：把 removal step/reason/path/截断文本转为诊断事件，再投影回旧 `DebugInfo`；配置条目上限与脱敏。

测试：扩展 `tests/debug.test.ts` 覆盖旧字段兼容、去重、截断和不泄漏 URL credentials；新增 `tests/contract/debug-privacy.test.ts`。

验收：removal 函数不再直接写共享 debug 数组。

