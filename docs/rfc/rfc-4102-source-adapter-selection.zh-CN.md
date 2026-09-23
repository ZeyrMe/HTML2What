# RFC-4102：Source adapter 探测、选择与回退

状态：`deferred`  | 父 PRD：[P4.1](../prd/p4-1-source-contract.zh-CN.md)  | 依赖：RFC-4101、RFC-2202

Story 拆分：[A/B/C 与测试计划](../stories/stories-4102-source-adapter-selection.zh-CN.md)

## 决策摘要

adapter 用廉价 probe 声明适用性，再由 orchestrator 按确定顺序尝试。API/source 结果只有通过完整性检查才优先，否则回退 DOM。

## 提案

- probe 只读 URL、预先采集的 DOM 指纹和宿主声明能力，不执行高成本网络请求。
- match 结果包含 specificity、requirements 和解释信息。
- adapter load 结果区分 success、not-applicable、unauthorized、incomplete、failed。
- DOM adapter 永远作为本地 fallback；回退产生 diagnostics/provenance。
- 用户可禁用 adapter，但不能通过规则注入可执行 adapter。

## 备选方案

- 第一条命中规则直接执行且不回退：拒绝，站点变化会造成硬失败。
- 并行请求所有 API：拒绝，权限、流量和隐私成本不合理。

## 验收

- 匹配、未授权、不完整、超时和异常都有状态机测试。
- 多 adapter 顺序确定且有解释输出。
- 无网络能力时纯 DOM 路径正常工作。

## 开放问题

- adapter 超时和取消由 core 默认值还是宿主注入 policy。
