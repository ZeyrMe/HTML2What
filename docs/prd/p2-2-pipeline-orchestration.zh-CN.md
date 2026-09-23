# P2.2 显式五阶段编排

状态：`deferred`  | 依赖：P2.1  | 类型：新契约重基线

子 RFC：[RFC-2201](../rfc/rfc-2201-stage-contracts.zh-CN.md)、[RFC-2202](../rfc/rfc-2202-orchestrator-state-machine.zh-CN.md)、[RFC-2203](../rfc/rfc-2203-stage-observability.zh-CN.md)

## 目标

把当前混在 `parseInternal` 中的流程拆成可观察、可单测的五个边界：`find -> recover -> filter -> normalize -> export`。本 PRD 只改变代码组织和数据传递，不重新设计规则语义。

## 非目标

- 不建立最终 Profile schema（见 P3）。
- 不把所有站点 extractor 一次性迁移到新规则目录（见 P4）。
- 不增加新的过滤器、平台 API 或输出格式。

## 阶段接口

```ts
find(ctx): LocatedContent
recover(ctx, located): RecoveredContent
filter(ctx, recovered): FilteredContent
normalize(ctx, filtered): NormalizedContent
exportDocument(ctx, normalized, options): ExportedOutput
```

过渡期的 `RecoveredContent`、`FilteredContent` 和 `NormalizedContent` 可以包装现有 HTML，但必须携带阶段诊断和来源引用，禁止以裸 `string` 作为所有阶段的唯一接口。

## 行为要求

- 当前执行顺序保持不变；历史上 contentSelector 与 contentHtml 的差异必须以适配器记录，不能在拆分时悄悄统一。
- 每一阶段都有开始、结束、失败和跳过状态。
- 阶段只消费上一个阶段的输出；不得回头修改已完成阶段的输入。
- 重试属于编排策略，不能藏在单个 extractor 或过滤函数内部。
- debug removal、timing 和错误恢复通过 context 暴露。

## 交付物

- 五阶段 orchestrator。
- 旧 `parse()`/`parseInternal()` 到新编排器的兼容入口。
- 阶段级测试夹具和零 diff 回归报告。
- 阶段数据结构的迁移说明。

## 验收标准

1. 每个阶段可在不启动浏览器的情况下单独测试。
2. 209 个 Markdown golden 与基线一致。
3. 关键 extractor 的 contentSelector、contentHtml 两条路径均覆盖。
4. 任一阶段失败都能指出阶段、输入摘要和可否回退。
5. 代码搜索确认 orchestrator 之外不再存在隐式二次完整管线入口；遗留入口必须有注释和迁移 issue。

## 风险与取舍

阶段对象会带来过渡期类型冗余。宁可先保留适配包装，也不要为了减少类型而让阶段继续共享可变 DOM；P3 完成后再收敛为 Profile。
