# RFC-2203：阶段错误、计时与 debug 事件

状态：`proposed`  | 父 PRD：[P2.2](../prd/p2-2-pipeline-orchestration.zh-CN.md)  | 依赖：RFC-2202

Story 拆分：[A/B/C 与测试计划](../stories/stories-2203-stage-observability.zh-CN.md)

## 决策摘要

orchestrator 发布结构化 stage events，并把内部异常归一为带阶段和可恢复性的错误。计时与 debug removal 使用同一事件通道，不改变输出行为。

## 提案

- 事件至少包括 stage/attempt 的 start、success、skip、failure、fallback。
- duration 使用单调时钟；事件只记录摘要，不默认保存整段正文。
- debug removals 记录规则、原因、节点路径和截断文本摘要。
- 公共 API 默认收集有限摘要；详细 listener 由调用方显式注入。
- listener 失败不能改变提取结果，只产生内部诊断。

## 备选方案

- 到处 `console.*`：拒绝，无法测试且污染宿主。
- 将所有事件持久化到 Profile：拒绝，运行遥测与文档语义不同。

## 验收

- 成功、跳过、失败、回退和 listener 异常路径均有测试。
- 禁止正文全文或 cookie 出现在默认事件快照。
- 关闭 debug 时性能与 bundle 增量满足预算。

## 开放问题

- 浏览器 User Timing API 是否仅由外层 adapter 映射，而不进入 core。
