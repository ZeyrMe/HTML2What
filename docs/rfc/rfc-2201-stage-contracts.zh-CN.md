# RFC-2201：五阶段数据契约

状态：`deferred`  | 父 PRD：[P2.2](../prd/p2-2-pipeline-orchestration.zh-CN.md)  | 依赖：RFC-2103

Story 拆分：[A/B/C 与测试计划](../stories/stories-2201-stage-contracts.zh-CN.md)

## 决策摘要

为 `find`、`recover`、`filter`、`normalize`、`export` 定义不同的标称类型，禁止用一个裸 `Document|string` 在全部阶段间传递。

## 提案

- 每个阶段结果包含 payload、stage diagnostics 和不可变 source reference。
- `LocatedContent` 明确 root、titleRoot、relatedRoots、confidence 和匹配证据。
- P2 过渡期允许 payload 包装现有 DOM；P3 再把 normalized payload 替换为 Profile。
- 阶段函数不得读取下游配置，例如 `filter` 不读取 Markdown flavor。
- 类型导入方向固定为 core contracts 向内，具体 adapter 向外。

## 备选方案

- 单一 `PipelineState` 在各阶段就地修改：拒绝，无法证明阶段边界和回滚。
- 立即引入最终 Profile：拒绝，会把机械拆分与行为重设计混合。

## 验收

- 五阶段均能用 in-memory 输入独立单测。
- TypeScript 阻止跳过阶段或把错误阶段结果传入下游。
- contentSelector/contentHtml 历史路径均能通过适配器进入契约。
- 全量 golden 零 diff。

## 开放问题

- 阶段 payload 是否使用 branded types，或以不可导出的构造器保证来源。
