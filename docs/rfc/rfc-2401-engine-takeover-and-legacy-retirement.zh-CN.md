# RFC-2401：新引擎接管与 legacy Defuddle 编排器退役

状态：`superseded`  | 父 PRD：[P2.4](../prd/p2-4-engine-takeover-legacy-retirement.zh-CN.md)  | 替代 RFC：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-2201、RFC-2202、RFC-2203、RFC-2301、RFC-3103、RFC-3303、RFC-4102、RFC-4203

Story 拆分：[A/B/C 与测试计划](../stories/stories-2401-engine-takeover-and-legacy-retirement.zh-CN.md)

历史执行证据：[Story A 事实矩阵](../stories/2401-story-a-retry-fact-matrix.zh-CN.md)、[Story B 接管验收](../stories/2401-story-b-takeover-evidence.zh-CN.md)、Story C 退役验收。RFC-2401 的历史迁移实现已完成，但其兼容产品目标由 RFC-6101 supersede。

## 决策摘要

唯一的运行时所有权决策：生产执行路径从 Defuddle legacy 编排器（`parse()` 的 retry 链 + `parseInternal` + `runOrchestratedPipeline` compat adapter）转移到 application extraction use case + 唯一五阶段 orchestrator。`Defuddle` 类退化为兼容 facade，只做 `ExtractionRequest`/`ExtractionResult` 的翻译；legacy 编排器与迁移期门禁在替代物经过生产验证后退役。

本 RFC 不引入新语义、不引入通用工作流引擎、不改变公共 API 形状。

## 现状事实（迁移起点）

- `Defuddle.parse()` 持有五段质量 retry：partial-selector retry、hidden retry、hidden-selector retry、index retry、schema.org retry；每次 retry 重新调用 `parseInternal`。
- `parseInternal` 负责 schema.org 缓存、metadata 缓存、legacy extractor 适配（selector/fallback/html 三路径）、working clone、并把五阶段打包进 `runOrchestratedPipeline`。
- `runOrchestratedPipeline` 是 RFC-2202 Story B 的 compat adapter：stage ports 的 body 是 legacy 步骤的逐字重放，orchestrator 在 `src/core/pipeline/`，但输入装配、retry、fallback 决策仍在 Defuddle 类中。
- 即：orchestrator 已存在，但"谁拥有运行时"尚未转移——这正是本 RFC 要解决的唯一问题。

## 设计

### ExtractionRequest / ExtractionResult

```text
ExtractionRequest = {
  document: Document        // 只读 source；所有权 clone 由 use case 触发
  url?: string
  options: DefuddleOptions  // 与现有公共选项一一对应
  signal?: AbortSignal
}
ExtractionResult = DefuddleResponse + 阶段诊断/attempt 摘要（迁移期可选暴露）
```

use case 是唯一的 request 消费者；它执行 preparation（RFC-2103）、构建 context（RFC-2101/2102）、调用 orchestrator、应用 `AttemptPolicy`、组装 result。`Defuddle.parse()/parseAsync()` 仅构造 request 并翻译 result。

### AttemptPolicy

把 legacy retry 链表达为显式策略数据：每条规则包含触发条件（wordCount 阈值）、override（如 `removePartialSelectors: false`）、接受条件（如 `> 2x wordCount`）、以及 schema/hidden-selector 等特殊 fallback 的目标阶段。policy 由 use case 交给 orchestrator；阶段函数与 facade 不解释 retry。每次 attempt 拥有独立 working clone 与 attempt ID（继承 RFC-2202）。

### Stage ports/adapters

五阶段 ports 保持 RFC-2201 契约；`runOrchestratedPipeline` 中的 stage adapter 逐个外移到 `src/stages/*` 的 adapter 模块，成为 orchestrator 的注入实现。迁移期间 adapter body 保持逐字等价；外移与入口切换是两个独立步骤（对应 Story B 内部的先后顺序）。

### Legacy facade

`Defuddle` 类保留构造签名、`parse()`、`parseAsync()` 等既有公共行为。类内的 schema/metadata 等私有缓存和实现细节迁移到 application use case 或其 adapter；facade 只构造 request、调用 `applicationExtract(request)` 并翻译 result。facade 禁止导入 `elements/*`、`removals/*`、extractor、markdown 实现（依赖测试断言）。

### 依赖方向

```text
src/index.ts / src/index.full.ts / src/node.ts
  -> Defuddle facade（迁移期间位于 src/defuddle.ts）
     -> src/application/（extraction use case）
        -> src/core/pipeline/（唯一 orchestrator + AttemptPolicy）
           -> stage ports/contracts

src/stages/*、src/sources/*、src/handlers/*
  -> 实现 stage ports；不得反向导入 facade 或 application use case
```

禁止反向依赖：orchestrator 不得导入 facade；stage adapter 不得导入 use case；facade 不得导入任何 stage/handler 实现。不引入数据驱动的通用工作流引擎——阶段仍是固定的五阶段（RFC-2202 已拒绝）。

### 门禁分类

**永久门禁（不可退役）**：

- 输入校验与 context 契约（RFC-2101/2102）。
- DOM ownership：live document 不可变（no-mutate 测试）。
- sanitizer：危险 URL/元素/属性剥离（XSS、`_stripUnsafeElements` 语义）。
- Profile validator 与 handler ABI 门禁（RFC-3103、RFC-4201/4203）。
- 公共契约门禁：API 形状、209 golden、UMD/node bundle、类型检查。

**迁移期门禁（满足退役条件后删除）**：

- legacy/new 双轨 diff 门禁（RFC-4401 harness 中针对编排器路径的部分）。
- `runOrchestratedPipeline` compat adapter 的逐字等价性断言。
- legacy 与新路径的重复 projection/profile 断言。

退役条件：Story B 的生产接管证据归档后，连续一个完整回归周期（`npm test` 全量 + JSDOM + fixture 零 diff）仅在新路径上通过，且旧入口已删除（旧入口删除与迁移门禁删除在同一 Story C 内完成，门禁先于删除记录失效原因）。

## 切换顺序

1. **准备/双轨验证**：ExtractionRequest/Result、AttemptPolicy 契约冻结；retry 事实矩阵固化；双轨测试仅存在于测试层。
2. **生产接管**：单一变更内完成入口翻转——Defuddle facade -> use case -> 唯一 orchestrator；stage adapter 外移；209 golden 零 diff + 全量回归作为放行条件。
3. **legacy/门禁退役**：删除 `parseInternal`、`runOrchestratedPipeline`、retry 链 legacy 副本与迁移期门禁；保留永久门禁。
4. **re-acceptance**：公共 API 契约测试、attempt 隔离测试、依赖边界测试重新运行；RFC/PRD/Story 状态更新。

步骤之间不得合并提交；每步可独立回滚。

## 备选方案

- **大爆炸重写（新入口直接替换，不做双轨验证）**：拒绝。retry 链语义隐晦，没有事实矩阵与双轨 diff 无法保证零 golden diff。
- **永久双轨（legacy 与新引擎并存，按 feature flag 切换）**：拒绝。两条完整管线的维护成本与回归定位成本永久存在，且违背"唯一 orchestrator"的架构目标。
- **仅改入口（Defuddle.parse 直接调用 use case，但 use case 内部继续复用 parseInternal）**：拒绝。只是转移了调用点，retry/fallback 决策仍在 legacy 编排器中，legacy 无法退役。

## 验收

- `Defuddle` facade 生产依赖测试通过：不导入 stage/handler/extractor/markdown 实现；Story B 暂存的 legacy 回滚材料不属于生产依赖，必须由可达性测试隔离，并在 Story C 删除。
- 入口路由测试：公共入口调用确实经过 use case -> orchestrator（以 spy/注入断言，而非类型推断）。
- 代码搜索：`parseInternal`、`runOrchestratedPipeline` 零匹配；orchestrator 唯一。
- AttemptPolicy 测试覆盖全部 legacy retry 规则（含 schema/hidden-selector 特例）及 attempt 隔离。
- 209 golden 零 diff、JSDOM、XSS、no-mutate 通过；永久门禁清单全部仍在运行，迁移期门禁确认删除。
- 依赖方向测试：无反向依赖。

## 回滚

- 生产接管阶段：回滚入口翻转 PR 即回到兼容模式；双轨测试仍在，风险局部。
- 退役阶段：原则上不可部分回滚——若退役后发现缺失语义，先在新路径补齐；只有整体接管失败时才恢复 legacy 入口（需重新评审本 RFC 状态为 `rejected` 或修订）。

## 开放问题

- `ExtractionResult` 中的 attempt 摘要是否对公共 API 暴露，还是仅用于 debug/profile（与 RFC-5301 的错误模型如何衔接）。
- `AttemptPolicy` 是否需要在 P4.4 平台迁移期间允许 per-source 覆盖，还是保持全局唯一。
- schema.org retry 中"sanitized clone 上搜索再回原 working doc"的语义在 use case 中如何映射为 attempt 输入，是否需要 context 级的临时文档替换 port。

## 实现收口记录

- Story C 已删除旧 retry 链、`parseInternal`、`runOrchestratedPipeline`、`src/stages/legacy/` 与对应 legacy 命名；生产 `src` 中旧标识零匹配。
- `Defuddle` facade 仍只负责 request/result 翻译；唯一 `runOrchestrator` 位于 `src/core/pipeline/orchestrator.ts`，应用层通过 `ExtractionSession` 注入 stage ports。
- RFC-4401 family migration harness、family-switch gate、输入/DOM ownership/sanitizer/Profile/handler ABI/公共 API/golden/XSS/no-mutate 等永久门禁未删除。
- 主 Agent 独立验收测试：`tests/integration/legacy-retirement.test.ts`（3/3）；完整回归与构建/类型/边界检查均通过。
