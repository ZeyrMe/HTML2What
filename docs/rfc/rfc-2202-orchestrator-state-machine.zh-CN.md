# RFC-2202：Orchestrator、重试与回退状态机

状态：`deferred`  | 父 PRD：[P2.2](../prd/p2-2-pipeline-orchestration.zh-CN.md)  | 依赖：RFC-2201

Story 拆分：[A/B/C 与测试计划](../stories/stories-2202-orchestrator-state-machine.zh-CN.md)

## 决策摘要

由唯一 orchestrator 推进阶段状态。重试、adapter 回退和可恢复失败只在 orchestrator 中决策，阶段函数本身不递归调用完整管线。

历史说明（RFC-7301）：本文“在 orchestrator 中决策重试/回退”的表述描述的是已退役的历史 policy wrapper，不是现役实现。现役 `runOrchestrator` 只推进固定五阶段顺序与状态记录；source fallback、attempt retry 和取消由 application policy contract（`src/application/canonical-async-extraction.ts`、`src/application/canonical-attempt-policy.ts`、`src/sources/fallback-policy.ts`）唯一承担，不存在第二套 fallback 状态机。

## 状态模型

每阶段有 `pending/running/succeeded/skipped/failed`。只有显式策略可从 failed 转为 fallback；重试必须记录原因、次数和替代输入。默认阶段顺序固定，不提供用户自定义任意排序。

## 提案

- 使用数据驱动的 stage plan，但 P2 只注册固定五阶段。
- 每次阶段执行生成唯一 attempt ID。
- 回退重新进入哪一阶段必须显式，例如 API source 失败回到 DOM source，而不是从 export 重跑全链。
- 取消信号在阶段边界检查，长操作自行协作取消。

## 备选方案

- 每个 extractor 自己 catch 并重试：拒绝，当前双路径问题会继续存在。
- 通用工作流引擎依赖：暂不采用，五阶段控制流简单且会增加包体积。

## 验收

- 状态转换表有完整测试，非法转换失败。
- 代码搜索确认 orchestrator 外不存在完整管线递归入口。
- 重试不会重复修改 live DOM或累加重复输出。
- golden 零 diff。

## 开放问题

- 对同步 DOM 阶段是否统一返回 Promise，以简化 adapter 与取消处理。
