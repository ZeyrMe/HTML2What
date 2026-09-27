# P2.4 新引擎接管与 legacy Defuddle 编排器退役

状态：`superseded`  | 依赖：P2.1、P2.2、P2.3、P3.1、P3.3、P4.1、P4.2  | 类型：历史架构迁移 / 兼容层退役

子 RFC：[RFC-2401](../rfc/rfc-2401-engine-takeover-and-legacy-retirement.zh-CN.md)

替代规划：[P6.1 独立新引擎硬分叉](p6-1-hard-fork-new-engine.zh-CN.md)。本 PRD 的实现记录保留为历史迁移证据，但“保留 legacy facade、旧公共契约和兼容回滚”不再是最终产品目标。

> 说明：上述依赖是契约前置——这些 PRD 的类型契约、orchestrator 状态机、exporter port 与 handler ABI 必须先稳定，P2.4 才有可切换的目标。契约前置不代表任何父 PRD 已 `accepted`；P2.4 的实施时间以依赖 RFC 的 `implemented` 状态为准。

## 目标

把运行时所有权从 legacy Defuddle 编排器（迁移前 `Defuddle.parse`/`parseInternal` 中的 retry 链与 `runOrchestratedPipeline` compat adapter）转移到新引擎：application extraction use case 驱动唯一的五阶段 orchestrator，`Defuddle` 类退化为兼容 facade。在替代物完成并经过生产接管验证之后，退役旧编排器、重复 fallback 与迁移期门禁。本 PRD 已完成三维验收。

## 术语定义

- **兼容模式**：本 PRD 启动时的生产状态；上述入口已在 Story B/C 中退役，保留该定义仅用于解释迁移起点。
- **完全更新模式**：新引擎的 application use case 持有 `ExtractionRequest` -> orchestrator -> `ExtractionResult` 的完整执行路径，quality retry/fallback 是 orchestrator 的显式 `AttemptPolicy`。
- **生产接管**：公共入口（`Defuddle` 类、`index.ts`/`index.full.ts`/`node.ts` 的导出）在运行时把请求转发给新引擎；Defuddle facade 只做参数与结果形状的翻译，不再拥有 retry、fallback 或阶段顺序。
- **门禁退役**：删除仅用于迁移期比对的测试与检查（legacy/new diff、compat adapter 存在性、重复 projection 断言）；永久安全与公共契约门禁不在退役范围。
- **唯一 orchestrator**：仓库中只存在一个推进 `find -> recover -> filter -> normalize -> export` 状态机的实现；`parseInternal`/`runOrchestratedPipeline` 不再是并行入口。

## 范围

- 运行时所有权切换：application extraction use case 成为唯一生产执行路径。
- legacy facade：`Defuddle` 类保留公共 API 形状，内部只翻译 `ExtractionRequest/Result`。
- 门禁分类与退役：区分永久门禁与迁移期门禁，后者在退役条件满足后删除。
- 旧入口删除：`parseInternal`、`runOrchestratedPipeline`、top-level retry 链、重复 schema/hidden/index fallback 的 legacy 副本。

## 非目标

- 不改变提取语义或 Markdown 输出；本 PRD 是行为保持的接管与退役。
- 不引入通用工作流引擎或用户可配置的任意阶段排序（继承 RFC-2202 的拒绝理由）。
- 不删除公共 API 或改变 `DefuddleResponse` 形状；破坏性 API 变化属于 P5.3。
- 不迁移浏览器扩展、picker、storage 等扩展项目职责。

## 交付物

- application extraction use case 与 `ExtractionRequest`/`ExtractionResult` 契约（由 RFC-2401 定义）。
- 生产入口切换：`Defuddle` facade -> use case -> 唯一 orchestrator。
- 门禁分类清单（永久 vs 迁移期）与迁移期门禁的删除记录。
- 旧编排器入口删除与全量回归报告（209 fixture 零 diff、linkedom/JSDOM、XSS、no-mutate）。

## 验收标准

1. **公共 API 不变**：`Defuddle` 类签名、`DefuddleResponse` 形状、UMD/node 导出与切换前一致；下游类型检查零变化。
2. **行为零回归**：209 个 Markdown golden 零 diff；`npm test`、JSDOM 回归、extractor XSS、no-mutate-live-doc 全部通过。
3. **唯一 orchestrator**：代码搜索确认 `parseInternal` 与 `runOrchestratedPipeline` 已删除；不存在第二个完整管线入口；orchestrator 状态转换测试仍通过。
4. **attempt 隔离**：每次 quality retry 使用独立的 working clone，不重复修改 live DOM、不累加重复输出（由 no-mutate 测试覆盖；历史上的 pipeline-fallback 测试随 RFC-7301 的 orchestrator policy wrapper 退役而删除，retry 隔离由 application attempt policy 契约测试覆盖）。
5. **facade 无策略**：legacy facade 不再包含 retry、fallback、stage sequencing 决策；这些决策只存在于 orchestrator 的 `AttemptPolicy`。
6. **永久门禁保留**：输入校验、DOM ownership、sanitizer、Profile validator、handler ABI、公共契约（API 形状、golden、XSS、no-mutate）门禁全部保留且通过。
7. **迁移门禁可删且已删**：legacy/new diff、compat adapter 存在性、重复 projection 断言等迁移期门禁在退役条件满足后被删除，删除本身有记录与评审。

## 完成判定（三维）

不以"代码存在"或"测试通过"单一维度判定完成：

- **contract**：`ExtractionRequest`/`Result`、`AttemptPolicy`、stage ports 契约与测试冻结；门禁分类清单评审通过。
- **production-path**：公共入口在运行时确实经过 use case -> 唯一 orchestrator，且有专属测试断言（不是仅靠类型推断）；生产接管证据（零 diff 回归报告 + 入口路由测试）归档。
- **legacy-retirement**：旧入口删除、迁移期门禁删除、文档与索引状态更新，三者全部完成后本 PRD 才可进入验收。

## 完成记录

- `contract`：`ExtractionRequest`/`ExtractionResult`、`AttemptPolicy`、stage ports 与永久门禁测试已冻结并通过。
- `production-path`：`Defuddle` facade -> application extraction -> `ExtractionSession` -> 唯一 `runOrchestrator`；Story B 接管证据与全量回归报告已归档。
- `legacy-retirement`：删除 `parseWithLegacyRetries`、`parseInternal`、`runOrchestratedPipeline` 及 `src/stages/legacy/`；旧命名清零，RFC-4401 family migration harness 与永久门禁保留。
- 独立 Story C 验收：`tests/integration/legacy-retirement.test.ts` 3/3 通过；`npm test`、`npm run test:jsdom`、typecheck、build、类型/边界 lint 与 release drill 均通过。

## 回滚条件

- 生产接管后任一 fixture 出现非零 diff 且无法以 facade 翻译层修复时，回滚到兼容模式（入口重新指向 legacy 编排器），迁移期门禁恢复。
- 退役后若发现唯一 orchestrator 缺失关键 fallback 语义（schema retry、hidden retry、index retry），先在 use case 中以 `AttemptPolicy` 补齐再继续；不允许以恢复旧入口代替补齐，除非宣布本次接管失败并整体回滚。

## 风险与取舍

- **retry 语义漂移**：legacy retry 链（partial-selector/hidden/hidden-selector/index/schema 五段）语义隐晦，迁移时容易改变阈值或顺序；必须先以事实矩阵固化再迁移。
- **双执行路径期风险**：接管前后若同时存在两个完整管线，回归定位困难；因此切换必须在单一 PR/发布内完成入口翻转，双轨只存在于测试中。
- **门禁误删**：把永久安全门禁当迁移期门禁删除；以分类清单与评审对抗。
- **facade 翻译层成为新上帝对象**：facade 只允许翻译参数与结果，不得重新积累提取逻辑。
