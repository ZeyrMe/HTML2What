# P8.3 Canonical stage injection 收缩

状态：`implemented`  | RFC：[RFC-7401](../rfc/rfc-7401-canonical-stage-injection-shrink.zh-CN.md)  | 前置：P8.1、P8.2、RFC-6201

## 背景

Graph Assisted 与源码调用者复核显示，`src/application/canonical-stage-execution.ts` 只有一个生产调用者，但携带了五个 stage factory 的可替换依赖、六个 factory/port 类型和默认别名。五个 factory 从未在生产路径替换，只为 364 行 contract test 提供模拟入口。

这套注入层不是 runtime contract，也不是扩展点；它重复表达了 canonical stage 的生产实现，并扩大了 application 的维护面。唯一仍有价值的测试 seam 是 runner：它能验证 stage execution 的单次调用、错误传播和 cover-image 提交时序。

## 目标

让 canonical stage execution 直接使用五个 canonical stage factory，只保留一个窄的 runner seam。压缩测试 fixture，继续验证应用层边界和提交时序。

## 非目标

- 不修改 `find -> recover -> filter -> normalize -> export` 顺序或任何 stage 算法；
- 不改变 `runOrchestrator`、stage factory 的公共/内部契约、Profile、exporter、source contract 或 hard-fork golden；
- 不删除 runner 的单次调用/error propagation/commit ordering 测试；
- 不把 stage factory 重新抽象成通用 workflow 或新增配置开关。

## 完成条件

1. `canonical-stage-execution.ts` 不再导出五个 stage factory 类型、`CanonicalStagePorts` 或 factory injection deps；生产实现直接调用 canonical factory。
2. 如保留测试 seam，只允许一个可选 runner override；默认路径直接使用 `runOrchestrator`。
3. `canonical-stage-execution-host.test.ts` 删除五套 factory mock，保留窄 runner、成功提交、失败不提交、真实 pipeline smoke 与 fail-closed 边界测试。
4. Node/JSDOM 全量、typecheck、build、lint、release check/drill 和 hard-fork golden 全部通过，golden 零 diff。
5. 文档和 Graph 索引反映 application-canonical 的收缩结果；变更可用单次 `git revert` 回滚。

## 退出判断

只有当生产代码不再携带无生产调用者的 stage factory 注入层，且测试仍能证明 canonical runner 与提交时序后，P8.3 才标记 `implemented`。
