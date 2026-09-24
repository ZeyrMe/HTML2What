# RFC-6201 Stories：新引擎四大契约收口与 legacy 编排迁移

父 RFC：[RFC-6201](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md)  | 顺序：A -> B -> C -> D

本 Story pack 只处理当前硬分叉的内部收口，不恢复任何历史兼容目标。每个 Story 必须有专属测试、共同回归和文档证据。

## Story A：冻结四大 contract 与新 golden

状态：`implemented`

交付：Public API、Profile、SourceDocument、Exporter contract 定稿；旧输入拒绝；新 golden manifest。

验收：contract tests 覆盖 success/lossy/failure union、schema/version、source failure、capability/degradation 和 deterministic golden。

完成证据：`tests/contract/rfc-6201-contract.test.ts`、`tests/contract/hard-fork-contract.test.ts`、`tests/contract/hard-fork-golden.test.ts`；验收当时定向 27/27，全量回归 150 个测试文件 / 1227 个测试，`npm run typecheck`、`npm run release:check`、`npm run release:drill` 均通过。

## Story B：canonical IR 与 ExtractionSession 迁移

状态：`in-progress`

交付：source/extractor 只返回 canonical IR；移除 `DefuddleResponse` assembly；保留基础设施 lifecycle；重试改为显式 policy。

验收：source/session contract、no-mutate、cancellation、diagnostics、attempt policy 和旧 response 零生产引用。

当前进度：已建立 DOM-free `CanonicalExtractionResult` 闭集 union，并让 hard-fork `read` 通过 `extractCanonicalAsync` 消费；stage export、同步 extractor 和 async extractor 输出已改为进入独立的 `CanonicalStageExport`，retry policy 的事实输入已收口为 `CanonicalAttemptFacts`，同步 policy 已直接消费 canonical attempt，legacy projection 已集中到 application-owned `src/application/canonical-projection.ts`。`runAttemptCanonical()` 的空文档与异常分支直接构造 `CanonicalStageExport`（`src/application/canonical-attempt-fallbacks.ts`）；ConversationExtractor 临时文档清理已改走 canonical `ExtractionSession`，不再重入 legacy facade（`src/extractors/_conversation.ts`）；公共 `src/public/read.ts` 已脱离 `Defuddle` facade 与 `DefuddleResponse`，经 `createApplicationExtraction`/`extractCanonicalAsync` 输出 canonical 边界。RFC-6201 Story D 第 1 批已完成：ExtractionSession 不再暴露 `runAttempt()`、不再组装或投影 `DefuddleResponse`，legacy projection 仅保留在 application facade boundary，async extractor 也只返回 canonical stage。第 3 批已完成：`src/defuddle.ts` 已从生产删除，历史 facade 仅保留在 `tests/helpers/legacy-facade.ts`。第 5 批已退役旧 compatibility/migration/legacy-new rollback 材料。仍未退役的是 legacy `ExtractionResult` API、legacy tests/fixtures 和测试 helper 引用。

当前证据：`src/application/contracts/canonical-extraction.ts`、`src/application/contracts/extraction.ts`、`src/application/canonical-projection.ts`、`src/application/canonical-attempt-fallbacks.ts`、`tests/contract/rfc-6201-canonical-extraction.test.ts`、`tests/contract/rfc-6201-attempt-facts.test.ts`、`tests/contract/rfc-6201-async-stage.test.ts`、`tests/contract/rfc-6201-sync-attempt.test.ts`、`tests/contract/rfc-6201-canonical-attempt-fallbacks.test.ts`、`tests/contract/rfc-6201-stage-input.test.ts`、`tests/contract/public-read-canonical-boundary.test.ts`、`tests/conversation-canonical-session.test.ts`；本轮定向 RFC-6201 contract 13/13，`npm run typecheck`、`lint:types`、`lint:behaviors`、`lint:module-boundaries` 通过。该证据证明 retry policy、同步/异步 extractor attempt、canonical 空文档/异常 fallback、ConversationExtractor、公共 `read` 与 ExtractionSession canonical-only attempt 均已脱离 session-level legacy response assembly；不代表 Story B 已完成：legacy facade/API 和历史测试仍在，兼容材料已由 Story D 第 5 批退役。

## Story C：五阶段新 contract 接线

状态：`in-progress`

交付：`find -> recover -> filter -> normalize -> export` 传递明确阶段对象；最终 stage ports 不再包装 legacy DOM/response 算法。

当前进度：export port 已不再 import 或构造 `DefuddleResponse`，改为输出 `CanonicalStageExport`；五阶段输入已迁移到 DOM-free 闭集 `CanonicalStageInputMetadata`（`src/stages/canonical-input.ts`），`pageMetaTags` 依赖移出 stage port，封面图升级改经 `CoverImageUpgradeBridge` 回写，`standardizeContent` 收窄为 `{ title }`；CLI 与 website worker 生产路径已改为 `read -> ValidatedDocumentProfile -> exportDocument`，CLI/website 的 JSON、HTML、Markdown 和 frontmatter 均只接受 canonical profile/claims，website playground 直接复用 `exportDocument` 而不再手写 renderer。其余阶段仍复用 legacy DOM 步骤，因此只完成边界子步骤。

当前证据：`tests/contract/rfc-6201-stage-export.test.ts`、`tests/contract/rfc-6201-stage-input.test.ts`、`tests/cli-contract.test.ts`、`tests/cli.test.ts`、`tests/debug.test.ts`、`tests/contract/hard-fork-golden.test.ts`；全量回归 160 个测试文件 / 1269 个测试。完整 stage contract、observer/timing、failure propagation、Profile validation 和 exporter integration 仍待完成。

## Story D：legacy runtime、门禁和迁移材料退役

状态：`in-progress`

交付：删除旧 runtime adapter、兼容 gate、migration harness、rollback material 和旧 compatibility report；更新全部现役文档。

验收：静态可达性搜索、全量 typecheck/test、Node/JSDOM、CLI/Worker integration、package/release smoke 和文档链接检查。

分批删除清单（每批先完成依赖迁移，再删生产接线，最后用专属验收证据锁定）：

1. **ExtractionSession legacy 语义退役**。状态：`implemented`（第 1 批）。依赖：Story B 收尾。生产接线：`src/application/extraction-session.ts` 已删除 `runAttempt()`、session-level projection、legacy response assembly 与 async compatibility wrapper；`src/application/extract.ts` 仅在保留 facade 边界投影。专属验收：`tests/contract/rfc-6201-canonical-attempt-fallbacks.test.ts`、`tests/contract/rfc-6201-stage-input.test.ts`，RFC-6201 contract 13/13，typecheck 与相关 lint 通过。
2. **`website/src/convert.ts` 与 playground 迁移**。状态：`implemented`（Story D 第 2 批）。生产接线：`website/src/convert.ts`、`website/src/index.ts`、`website/src/client/parser.ts`、`website/src/client/playground.ts` 与 `website/src/docs-content.ts` 均消费 canonical `read`/`exportDocument`；旧 response 字段、合成 `legacy-response` claims 与手写 Profile renderer 已删除。专属验收：`website/tests/convert-canonical.test.ts`、`website/tests/parser-canonical.test.ts` 16 个定向用例，另有 `website/tests/format-html.test.ts`、`website/tests/syntax-highlighting.test.ts` 7 个用例；`npm run typecheck`、website build、`lint:types`、`lint:boundaries`、`lint:module-boundaries` 通过。第 5 批兼容材料退役已完成；剩余为 Story D 第 4 批 legacy tests/fixtures 迁移。
3. **`src/defuddle.ts` facade 删除**。状态：`implemented`（第 3 批）。依赖：第 1、2 批。生产接线：`src/defuddle.ts` 本体已删除（生产路径零 import，`src/node.ts` 早已无其导出残留，仅余注释已更新）；该类逐字保留在明确标记的历史测试边界 `tests/helpers/legacy-facade.ts`，供第 4 批迁移前继续运行 legacy tests，legacy fixtures 仍待第 4 批处理；compat harness/rollback 材料已在第 5 批退役。专属验收：`rg "src/defuddle"` 生产代码零命中（仅注释性历史说明），`tests/contract/package-exports.test.ts` 新增静态断言（`src/defuddle.ts` 不存在、`src/**` 零 import 旧 facade、`dist/defuddle.*` 不再发布），typecheck、`lint:types`、`lint:module-boundaries` 通过，全量测试无新增失败。
4. **legacy tests/fixtures 迁移或删除**。依赖：第 1、3 批。接线位置：`tests/helpers/legacy-defuddle.ts`、`tests/schema-fallback.test.ts`、`tests/perf.test.ts`、`tests/no-mutate-live-doc.test.ts`、`tests/gmail-published-date.test.ts`、`tests/reddit-author.test.ts`、`tests/extractor-attributes.test.ts`、`tests/integration/engine-takeover.test.ts`、`tests/integration/extractor-stage-contracts.test.ts`、`tests/unit/input-context-bridge.test.ts` 及 `tests/contract/*-handler*.test.ts` 的 publicEntry/publicFullEntry 断言。专属验收：等价 canonical/golden 门禁先落地再删旧断言。状态：`in-progress`（第 4 批 a 组已完成）：`tests/contract` 中 media/math/code-handler、media-candidates、code-evidence 的 publicEntry/publicFullEntry 断言已改指真实公共入口 `src/node`/`src/browser`；`live-dom-immutability`、`exporter-entrypoint`、`code-family-switch` 导出路径、`rfc-6201-canonical-attempt-fallbacks` 的 facade 用例已迁移到 canonical `read`/`exportDocument` 或 application canonical 边界；新增静态 contract `tests/contract/no-legacy-test-helpers.test.ts`：`src/` 与现役 contract tests 禁止 import `tests/helpers/legacy-*`，唯一遗留 `math-family-switch.test.ts`（依赖无 canonical 等价的 legacy filter options）列入显式 pending 名单且只可缩减。`no-mutate-live-doc.test.ts` 的普通 read/ownership 场景已迁移到 canonical `read`（3/3 通过），其仍依赖 `removeImages` 的重复解析场景保留在历史 helper。当前新增的 canonical `subscript/superscript` 语义已补齐 Profile、validator、adapter、exporter 和属性包裹回归，但 fixture/golden、行为矩阵和 capability report 生成物尚未验收，不能更新基线。剩余：`tests/contract/math-family-switch.test.ts` 与根目录/integration/unit 的其余 legacy 依赖测试（见未迁移清单），legacy helpers 文件因仍有引用而保留。第 4 批 b 组（本轮）：`tests/full-bundle.test.ts` 的 markdown/separateMarkdown 响应断言已迁移到 canonical `read` -> `exportDocument`（commonmark/html）；`tests/conversation-canonical-session.test.ts` 的模块求值顺序副作用 import 已由 legacy helper 改为生产入口 `src/node`；`tests/media-removal.test.ts` 审计后保留 legacy —— canonical Profile 将 `video`/`source` 作为透明 passthrough 处理，无文本子节点的 video 不会保留，media 保留断言暂无 canonical 等价（行为缺口已记录）。
5. **旧 compatibility harness/gates 删除**。状态：`implemented`（第 5 批）。依赖：前四批的生产接线已完成；第 4 批剩余的测试 helper 迁移不再阻塞生产退役。已删除旧 Markdown compatibility gate、dual-run diff、legacy/new migration rollback flag、migration harness 与旧 release compatibility report；`scripts/release/clean-install-smoke.mjs` 中遗留死分支同步删除。专属验收：`tests/contract/rfc-6201-legacy-compat-material.test.ts` 5/5、定向 release/boundary/contract 32/32、`release:check`、`release:drill`、clean-install smoke、typecheck、全部 lint 门禁通过。正常候选版本 release rollback drill 保留，不属于迁移回滚材料。

## 第 4 批 b 组更正（2026-09-24）

media 不再是“暂无 canonical 等价”的 pending 项。`tests/media-removal.test.ts` 已迁移为 canonical media contract，`ProfileMediaNode` 明确承载 video/source/poster/controls；HTML 保留闭集结构，CommonMark/GFM/Obsidian 返回显式 media degradation，plain 返回可读文本并发出 `plain-text/media-fallback`，危险 source 候选逐项 fail-closed。media 专项验收为 `tests/contract/media-profile-contract.test.ts` 7/7、`tests/media-removal.test.ts` 1/1、behavior/capability gates 18/18。第 4 批剩余范围是其他 legacy tests/fixtures。

## 统一完成条件

- 每个 Story 的专属测试和共同回归通过。
- RFC-6201 的四大 contract 在代码、测试和文档中只有一个定义。
- 旧兼容材料只保留为明确标记的历史文档，不再进入生产或 release gate。
