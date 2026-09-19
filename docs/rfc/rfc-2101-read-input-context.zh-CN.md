# RFC-2101：ReadInput 与 ProcessingContext

状态：`proposed`  | 父 PRD：[P2.1](../prd/p2-1-context-clone.zh-CN.md)  | 依赖：P0

Story 拆分：[A/B/C 与测试计划](../stories/stories-2101-read-input-context.zh-CN.md)

## 决策摘要

一次读取使用显式 `ReadInput` 创建唯一 `ProcessingContext`。context 拥有工作文档、有效 URL、选项、诊断、计时和 source 信息；阶段不得再从模块变量或调用方 live DOM 隐式取值。

## 提案

- `ReadInput` 接受 `document` 或 `html`，并可携带调用方 URL；至少有一种内容输入。
- URL 按“显式 canonical URL、Document URL、调用方 fallback URL”解析，最终值连同来源写入 context。
- options 在入口完成默认值合并并冻结，后续阶段只读。
- context 只保存一次调用的数据，禁止跨调用复用或缓存可变 DOM。
- 公共结果不直接暴露内部 context；diagnostics/timings 通过稳定投影返回。

## 备选方案

- 继续给函数传多个可选参数：拒绝，无法表达所有权和 URL 来源。
- 使用全局 request-local store：拒绝，浏览器与 Node 环境行为不一致，测试隔离困难。

## 迁移

先由旧 `parse()` 创建 context，再让现有 `parseInternal` 从 context 读取值。所有旧参数迁移完后删除双写；此 RFC 不改正文算法。

## 验收

- document/html/URL 组合的表驱动测试覆盖优先级和错误码。
- 并发调用之间无 diagnostics、options 或 DOM 泄漏。
- 全量 Markdown golden 零 diff。

## 开放问题

- `AbortSignal` 是放入 `ReadOptions`，还是作为调用控制参数单独传入。
