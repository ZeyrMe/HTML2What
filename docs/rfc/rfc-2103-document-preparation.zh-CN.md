# RFC-2103：入口文档准备

状态：`deferred`  | 父 PRD：[P2.1](../prd/p2-1-context-clone.zh-CN.md)  | 依赖：RFC-2102

Story 拆分：[A/B/C 与测试计划](../stories/stories-2103-document-preparation.zh-CN.md)

## 决策摘要

把 shadow DOM 展开、React streaming SSR 解析、metadata 快照和基础 URL 固定为独立 `prepareDocument` 步骤。它发生在 clone 之后、`find` 之前，不算网页语义阶段。

## 提案

- 输入是 working `DomDocument` port，输出是同一所有权域内的 `PreparedDocument`。
- 每个 preparation pass 声明顺序、是否幂等和诊断代码。
- closed shadow root、未完成 stream 等无法访问内容只记录诊断，不伪造结构。
- metadata/JSON-LD 在破坏性过滤前快照，但不在此步骤解释正文语义。
- preparation 不执行网络请求和脚本。

## 备选方案

- 将各准备动作分散到 find/recover：拒绝，会让阶段输入不稳定。
- 把 preparation 算作 recover：拒绝，前者建立可处理副本，后者恢复网页语义。

## 验收

- 单独测试 shadow DOM、streaming SSR、metadata 和重复执行。
- 每个 pass 都可禁用以定位回归，但公共默认顺序固定。
- preparation 前后调用方 DOM 不变，现有 golden 零 diff。

## 开放问题

- declarative shadow DOM 在各 DOM 实现中的最低兼容策略。
