# RFC-2401 Stories：新引擎接管与 legacy Defuddle 编排器退役

父 RFC：[RFC-2401](../rfc/rfc-2401-engine-takeover-and-legacy-retirement.zh-CN.md)  | 替代规划：[RFC-6101](../rfc/rfc-6101-hard-fork-new-engine.zh-CN.md)  | 顺序：A -> B -> C

状态：`superseded`。A/B/C 的验收记录是历史兼容迁移证据；最终产品不再沿用本 pack 的旧 facade、旧输出和兼容回滚目标。

当前锚点：`Defuddle.parse()` 的五段 retry 链、`parseInternal`、`runOrchestratedPipeline` compat adapter。目标边界：`src/application/` 持有 use case，`src/core/pipeline/` 持有唯一 orchestrator，`Defuddle` 只剩 facade。**顺序约束：Story C 不得在 Story B 的生产接管证据归档之前执行。** Story A 的冻结矩阵见[独立事实矩阵](2401-story-a-retry-fact-matrix.zh-CN.md)。

## Story A：迁移准备——事实矩阵与契约冻结

历史验收状态：`accepted`。事实矩阵见[独立事实矩阵](2401-story-a-retry-fact-matrix.zh-CN.md)。

交付：

- legacy retry 事实矩阵：逐条记录五段 retry 的触发条件、override、接受阈值、与 schema/hidden-selector 特例（wordCount < 200/50 阈值、2x/1.5x 接受条件、`removePartialSelectors`/`removeHiddenElements`/`removeLowScoring`/`removeContentPatterns`/`contentSelector` override），作为 `AttemptPolicy` 的行为规范。
- 门禁分类清单：永久门禁（输入/DOM ownership/sanitizer/Profile/ABI/公共契约）与迁移期门禁（legacy/new diff、compat adapter 等价断言、重复 projection）逐项登记及注明退役条件。
- `ExtractionRequest`/`ExtractionResult` 与 `AttemptPolicy` 类型契约及纯函数单元测试（类型 + policy 规则求值），不接入任何入口。

测试：新增 `tests/contract/extraction-request.test.ts` 与 `tests/unit/attempt-policy.test.ts`；现有全量 `npm test` 零 diff（本 Story 不改变生产行为）。

验收：不修改 `Defuddle.parse`/`parseInternal` 行为；事实矩阵与实际代码一一对应（以现有 retry 代码逐条核对）；契约模块 DOM-free。

回滚边界：纯新增，revert 即回滚；不产生任何行为变化。

## Story B：生产路径切换——facade 与唯一 orchestrator

历史验收状态：`accepted`。接管调用链与独立回归证据见[Story B 接管验收证据](2401-story-b-takeover-evidence.zh-CN.md)。

交付：

- application extraction use case：消费 `ExtractionRequest`，执行 preparation -> context -> orchestrator -> AttemptPolicy -> result 组装。
- `runOrchestratedPipeline` 中的 stage adapter 外移为注入 orchestrator 的独立 adapter（body 逐字等价）。
- legacy retry/fallback 链迁移为 `AttemptPolicy` 规则；每次 attempt 独立 working clone。
- 入口翻转：`Defuddle.parse()/parseAsync()` 改为构造 request、调用 use case、翻译 result；删除 facade 内 retry 决策。`parseInternal`/`runOrchestratedPipeline` 本 Story 暂保留为回滚路径（不再被生产入口调用）。

测试：新增 `tests/integration/engine-takeover.test.ts`——spy 断言公共入口经过 use case -> orchestrator；AttemptPolicy 规则对 fact 矩阵逐条回放；attempt 隔离（复用 no-mutate 模式）。保持 `npm test` 全量、JSDOM、209 golden 零 diff、XSS、debug 测试通过。

验收：facade 的生产依赖测试通过（不导入 stage/handler/extractor/markdown 实现）；Story B 暂存的 legacy 回滚材料不可由生产入口到达；依赖方向无反向依赖；接管证据（回归报告 + 入口路由测试）归档并链接到 RFC-2401。

回滚边界：入口翻转为单一 revert 点，回到兼容模式；stage adapter 外移与入口翻转若需分开回滚，先回滚入口再回滚外移，不允许只回滚一半留下两条半接线。

## Story C：legacy 编排器与迁移期门禁退役

历史验收状态：`accepted`。

交付：

- 删除 `parseInternal`、`runOrchestratedPipeline`、`LegacyPipelineInput` 及 facade 内的 legacy retry 残留；确认仓库唯一 orchestrator。
- 删除迁移期门禁：legacy/new 双轨 diff（编排器路径部分）、compat adapter 等价性断言、重复 projection 断言；保留全部永久门禁。
- 更新 RFC-2401、P2.4、Story 索引与架构文档状态；记录删除清单与理由。

测试：删除前重跑 Story B 全量回归；删除后重跑公共 API 契约测试、orchestrator 状态机测试、AttemptPolicy 测试、209 golden、JSDOM、XSS、no-mutate；代码搜索断言 `parseInternal`/`runOrchestratedPipeline` 零匹配。

验收：以 P2.4 完成判定三维（contract / production-path / legacy-retirement）逐项核对；永久门禁清单全部在运行；迁移期门禁删除有评审记录。

### Story C 实现与独立验收记录

- 删除 `src/application/extraction-session.ts` 尾部旧 retry 链及 `parseInternal`/`runOrchestratedPipeline`；文件由原 `legacy-session.ts` 中性迁移而来。
- `src/stages/legacy/ports.ts` 迁移为 `src/stages/ports.ts`，`Legacy*` 类型与 `createLegacyStagePorts` 改为中性命名；生产 `src` 中旧标识零匹配。
- `src/defuddle.ts` 保持纯 facade；`runOrchestrator` 唯一实现仍在核心管线，RFC-4401 harness 与 family-switch gate 未误删。
- 主 Agent 新增 `tests/integration/legacy-retirement.test.ts`，覆盖旧标识清零、唯一 orchestrator/应用路径和永久门禁保留，3/3 通过。
- 独立回归：`npm test`、`npm run test:jsdom`（各 170 files / 1390 tests）、`npm run typecheck`、`npm run build`、`npm run lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`lint:behaviors`、`npm run release:drill -- --write` 与 release-drill/family-switch 专项均通过。

回滚边界：删除提交本身可 revert 恢复旧入口，但 revert 意味着接管失败——必须重新评审 RFC-2401 状态，不允许把 revert 当作常规回滚手段。
