# RFC-3301：诊断代码与错误边界

状态：`deferred`  | 父 PRD：[P3.3](../prd/p3-3-diagnostics-provenance.zh-CN.md)  | 依赖：RFC-2203

Story 拆分：[A/B/C 与测试计划](../stories/stories-3301-diagnostic-taxonomy.zh-CN.md)

## 决策摘要

诊断采用稳定 code、severity、stage、location 和有限 details。可恢复内容问题与终止读取的错误分开建模，不以自由文本作为程序判断依据。

## 提案

- code 命名按域分组，例如 `SOURCE_*`、`RECOVER_*`、`PROFILE_*`、`EXPORT_*`。
- severity 为 info/warning/error；是否终止由显式 `recoverable` 决定。
- message 面向人类且可变化，code 和 details schema 才是兼容接口。
- location 使用 Profile path、DOM path 摘要或 source reference，不保存节点对象。
- 同 code/location/handler 可去重并增加 count。

## 备选方案

- 只抛异常：拒绝，部分恢复无法表达。
- 仅用 logger：拒绝，调用者无法基于结果做质量判断。

## 验收

- 诊断 catalog 有唯一 code 和 details schema。
- 阶段异常可稳定映射，保留 cause 但不默认序列化 stack。
- 去重顺序确定，适合 golden。

## 开放问题

- 是否为 code 提供长期弃用窗口，还是仅在 major 版本保证稳定。
