# RFC-4203：Handler 调度、防重入与失败隔离

状态：`deferred`  | 父 PRD：[P4.2](../prd/p4-2-handler-registry.zh-CN.md)  | 依赖：RFC-4202

Story 拆分：[A/B/C 与测试计划](../stories/stories-4203-handler-scheduling-idempotency.zh-CN.md)

## 决策摘要

handler 执行顺序由 stage、依赖图、规则特异性和稳定 tie-break 决定。每次执行带 invocation key，重复匹配不得二次破坏结果。

## 提案

- recover 全部完成后才进入 filter；normalize handler 不回写 recover 标记。
- invocation key 至少含 handler、rule、目标节点和参数 hash。
- handler 声明 idempotent；非幂等 handler 必须由 runtime 保证最多一次。
- 单节点失败默认隔离并记录 failed；破坏文档不变量的失败终止阶段。
- 内部保护标记有命名空间，并在 Profile 生成前清除。

## 备选方案

- 按文件导入顺序执行：拒绝，不可解释且重构会改变行为。
- 所有 handler 异常都继续：拒绝，可能在损坏 DOM 上产生误导结果。

## 验收

- 拓扑、特异性、平局、重复执行和故障隔离都有测试。
- 同一输入重复运行 recover/normalize 得到相同结果。
- 调度解释信息可定位为什么某 handler 先执行。

## 开放问题

- DOM 节点 identity 在 clone/替换后的 invocation key 策略。
