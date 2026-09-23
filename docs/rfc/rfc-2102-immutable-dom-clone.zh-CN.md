# RFC-2102：不可变输入与 DOM clone

状态：`deferred`  | 父 PRD：[P2.1](../prd/p2-1-context-clone.zh-CN.md)  | 依赖：RFC-2101

Story 拆分：[A/B/C 与测试计划](../stories/stories-2102-immutable-dom-clone.zh-CN.md)

## 决策摘要

调用方提供的 Document 视为只读。入口在任何 lazy image、`srcSet`、`noscript` 或 removal 操作前创建工作副本，所有阶段只持有副本引用。

## 提案

- clone 策略由 DOM adapter 实现，core 只依赖 `cloneDocument()` port。
- 保留 doctype、base URL、head metadata 和正文；script 的执行状态不被复制或触发。
- 对无法可靠 clone 的 DOM 实现返回结构化失败，不回退到修改原文档。
- debug 模式也不得突破不可变保证。
- 使用 before/after 序列化与关键节点对象属性双重断言，避免仅字符串比较漏掉属性变化。

## 备选方案

- 仅对即将修改的节点 clone-on-write：暂不采用，所有权复杂且容易漏写路径。
- 接受“浏览器调用会修改 live DOM”：拒绝，与独立引擎契约冲突。

## 迁移与回滚

先覆盖已知变异点，再把 clone 提前到入口。若性能回归超出预算，只能回滚此 RFC 或优化 adapter，不能取消不可变契约。

## 验收

- 覆盖 `srcSet`、lazy attributes、`noscript`、`removeImages` 和两次连续调用。
- linkedom 与 JSDOM 均证明输入 DOM 不变。
- 记录 clone 时间和峰值内存基线；Markdown golden 零 diff。

## 开放问题

- 是否需要为已经由宿主创建的隔离 Document 提供显式 `ownership: 'transfer'` 快速路径；默认仍为 clone。
