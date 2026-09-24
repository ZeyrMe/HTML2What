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

当前进度：已建立 DOM-free `CanonicalExtractionResult` 闭集 union，并让 hard-fork `read` 通过 `extractCanonicalAsync` 消费；stage export、同步 extractor 和 async extractor 输出已改为进入独立的 `CanonicalStageExport`，retry policy 的事实输入已收口为 `CanonicalAttemptFacts`，同步 policy 已直接消费 canonical attempt。`runAttemptCanonical()` 的空文档与异常分支直接构造 `CanonicalStageExport`（`src/application/canonical-attempt-fallbacks.ts`）；ConversationExtractor 临时文档清理已改走 canonical `ExtractionSession`，不再重入 legacy facade（`src/extractors/_conversation.ts`）；公共 `src/public/read.ts` 已脱离 `Defuddle` facade 与 `DefuddleResponse`，经 `createApplicationExtraction`/`extractCanonicalAsync` 输出 canonical 边界。RFC-6201 Story D 第 1 批已完成：ExtractionSession 不再暴露 `runAttempt()`、不再组装或投影 `DefuddleResponse`，application projection 也已删除，async extractor 只返回 canonical stage。第 3 批已完成：`src/defuddle.ts` 已从生产删除，历史测试 helper 本体也已删除；第 5 批已退役旧 compatibility/migration/legacy-new rollback 材料。第 4 批已清零现役测试 helper import，website 搜索/playground 漂移和 release drill 生成证据也已修正；`extractor-runtime.ts` 已通过 `extractor-registry-provider.ts` 隔离 concrete registry 依赖，`BaseExtractor` 与全部现役 concrete extractor 已改用 `SourceExtractorOutput`，并由 `tests/contract/base-extractor-contract.test.ts` 锁定旧结果类型依赖清零。source stage 分类已收口为二值 contract（RFC-6201）：`src/sources/extractor-stage.ts` 不再区分 selector 命中与 selector-miss fallback 两个 legacy stage kind，改为 `selector`（携带 `matched` 标志）与 `html` 两值，并删除生产零消费的 legacy diagnostics 数组；session 行为不变，`tests/integration/extractor-stage-contracts.test.ts` 已同步。旧 extractor 类型模块 `src/types/extractors.ts` 已整体删除：对话业务类型 `ConversationMessage`/`ConversationMetadata`/`Footnote` 已迁入 extractor-local contract `src/extractors/conversation-contracts.ts`（仅 `_conversation`/chatgpt/claude/gemini/grok 与 extractor-xss 测试使用，不进入 Profile/source contract），`ExtractorResult`/`ExtractorVariables`/`ExtractedContent` 已删除，测试中仅为返回值形状的使用已改用 `SourceExtractorOutput`；`tests/contract/base-extractor-contract.test.ts` 已改为 fail-closed 断言旧模块不存在、生产零导入、对话 contract 可导入。剩余为 concrete extractor 的 legacy runtime 实现、其他 legacy fixture/test 的迁移、standardize 和五阶段内部 legacy DOM 算法。

当前证据：`src/application/contracts/canonical-extraction.ts`、`src/application/contracts/extraction.ts`、`src/application/canonical-attempt-fallbacks.ts`、`src/sources/contracts.ts`、`src/sources/extractor-runtime.ts`、`src/sources/extractor-registry-provider.ts`、`src/sources/extractor-stage.ts`、`src/extractors/_base.ts`、现役 `src/extractors/*.ts`、`tests/contract/extractor-source.test.ts`、`tests/contract/legacy-extractor-runtime-provider.test.ts`、`tests/contract/base-extractor-contract.test.ts`、`tests/contract/rfc-6201-canonical-extraction.test.ts`、`tests/contract/rfc-6201-attempt-facts.test.ts`、`tests/contract/rfc-6201-async-stage.test.ts`、`tests/contract/rfc-6201-sync-attempt.test.ts`、`tests/contract/rfc-6201-canonical-attempt-fallbacks.test.ts`、`tests/contract/rfc-6201-stage-input.test.ts`、`tests/contract/stage-host-standardize-boundary.test.ts`、`tests/contract/public-read-canonical-boundary.test.ts`、`tests/conversation-canonical-session.test.ts`、`tests/integration/extractor-stage-contracts.test.ts`（二值 source stage contract 单元/集成验收）；本轮 source/runtime、旧 extractor 类型模块删除与 RFC-6201 定向 contract、`npm run typecheck`、`lint:types`、`lint:behaviors`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、全量 `npm test`（168 文件 / 1274 测试）通过。该证据证明 retry policy、同步/异步 extractor attempt、source output/options structural boundary、registry provider 转发边界、BaseExtractor 与全部 concrete extractor 输出契约、normalize standardize host 边界、canonical 空文档/异常 fallback、ConversationExtractor、公共 `read` 与 ExtractionSession canonical-only attempt 均已脱离 session-level legacy response assembly；不代表 Story B 已完成：concrete extractor 的 legacy runtime 实现、standardize、五阶段内部 legacy DOM 算法和历史测试/fixture 仍在，兼容材料已由 Story D 第 5 批退役。

## Story C：五阶段新 contract 接线

状态：`in-progress`

交付：`find -> recover -> filter -> normalize -> export` 传递明确阶段对象；最终 stage ports 不再包装 legacy DOM/response 算法。

当前进度：export port 已不再 import 或构造 `DefuddleResponse`，改为输出 `CanonicalStageExport`；五阶段输入已迁移到 DOM-free 闭集 `CanonicalStageInputMetadata` 与 `CanonicalStageOptions`（`src/stages/canonical-input.ts`），`pageMetaTags` 依赖移出 stage port，封面图升级改经 `CoverImageUpgradeBridge` 回写，`ExtractionSession` metadata cache 已收窄为 stage 所需七字段 snapshot，`standardizeContent` 收窄为 `{ title }`；CLI 与 website worker 生产路径已改为 `read -> ValidatedDocumentProfile -> exportDocument`，CLI/website 的 JSON、HTML、Markdown 和 frontmatter 均只接受 canonical profile/claims，website playground 直接复用 `exportDocument` 而不再手写 renderer。其余阶段仍复用 legacy DOM 步骤，source runtime 的 registry provider 已隔离，normalize port 已改由 `StageHost.standardizeContent` 能力接线，但 BaseExtractor、stage adapter、standardize 实现本体和其他 legacy DOM 算法仍未迁移，因此只完成边界子步骤。normalize-stage 边界迁移已开始：现役 footnote 标准化模块已原样迁入 `src/stages/normalize/footnotes.ts`（输出逐字不变），ports 与 `ExtractionSession` 改从该 contract 导入，旧 `src/elements/footnotes.ts` 已删除，专属证据为 `tests/contract/footnote-normalize-stage.test.ts`；现役 heading 标准化模块（`headingRules` / `removePermalinkAnchors` / `isPermalinkAnchor`）已从旧 `src/elements/headings.ts` 原样迁入 `src/stages/normalize/headings.ts`（行为与导出契约逐字不变），`src/standardize.ts` 与现役测试改从该 normalize-stage contract 导入，旧模块已删除（无转发壳/兼容别名），fail-closed 证据为 `tests/contract/heading-normalize-stage.test.ts`；现役 image 标准化规则（`imageRules`）已从旧 `src/elements/images.ts` 原样迁入 `src/stages/normalize/images.ts`（行为与导出契约逐字不变，仅调整相对 import），`isBase64Placeholder` 抽出到共享 utility `src/utils/image-placeholders.ts`（removal stage 不再反向依赖 normalize stage），`src/standardize.ts` 与 `src/removals/small-images.ts` 已切换现役引用，旧 `src/elements/images.ts` 已删除（无转发壳/兼容别名），fail-closed 证据为 `tests/contract/image-normalize-stage.test.ts`；footnote/heading/image 算法本体替换仍待后续批次。legacy callout 算法本体已删除：`src/elements/callouts.ts`（`standardizeCallouts`）经静态检查确认生产、测试与现役构建入口零 import 后整体删除（无转发壳/兼容别名），callout recover 行为由现役 `src/stages/recover/callouts.ts`（`recoverCalloutFamily`）+ `src/handlers/callouts/` 承担，运行逻辑未改；fail-closed 证据为 `tests/contract/legacy-callout-retirement.test.ts`（断言旧文件不存在、生产 `src` 零引用 `elements/callouts`/`standardizeCallouts`，并保留 `recoverCalloutFamily` 真实行为断言）。

当前证据：`tests/contract/rfc-6201-stage-export.test.ts`、`tests/contract/rfc-6201-stage-input.test.ts`、`tests/contract/stage-host-standardize-boundary.test.ts`、`tests/cli-contract.test.ts`、`tests/cli.test.ts`、`tests/debug.test.ts`、`tests/contract/hard-fork-golden.test.ts`、`tests/contract/footnote-normalize-stage.test.ts`、`tests/contract/heading-normalize-stage.test.ts`、`tests/contract/legacy-callout-retirement.test.ts`、`tests/contract/legacy-math-facade-retirement.test.ts`、`tests/contract/image-normalize-stage.test.ts`；当前全量回归为 173 个测试文件 / 1305 个测试。完整 stage contract、observer/timing、failure propagation、Profile validation 和 exporter integration 仍待完成。

## Story D：legacy runtime、门禁和迁移材料退役

状态：`in-progress`

交付：删除旧 runtime adapter、兼容 gate、migration harness、rollback material 和旧 compatibility report；更新全部现役文档。

验收：静态可达性搜索、全量 typecheck/test、Node/JSDOM、CLI/Worker integration、package/release smoke 和文档链接检查。

分批删除清单（每批先完成依赖迁移，再删生产接线，最后用专属验收证据锁定）：

1. **ExtractionSession legacy 语义退役**。状态：`implemented`（第 1 批）。依赖：Story B 收尾。生产接线：`src/application/extraction-session.ts` 已删除 `runAttempt()`、session-level projection、legacy response assembly 与 async compatibility wrapper；`src/application/extract.ts` 已删除 application projection。专属验收：`tests/contract/rfc-6201-canonical-attempt-fallbacks.test.ts`、`tests/contract/rfc-6201-stage-input.test.ts`，RFC-6201 contract 13/13，typecheck 与相关 lint 通过。
2. **`website/src/convert.ts` 与 playground 迁移**。状态：`implemented`（Story D 第 2 批）。生产接线：`website/src/convert.ts`、`website/src/index.ts`、`website/src/client/parser.ts`、`website/src/client/playground.ts` 与 `website/src/docs-content.ts` 均消费 canonical `read`/`exportDocument`；旧 response 字段、合成 `legacy-response` claims 与手写 Profile renderer 已删除。专属验收：`website/tests/convert-canonical.test.ts`、`website/tests/parser-canonical.test.ts` 16 个定向用例，另有 `website/tests/format-html.test.ts`、`website/tests/syntax-highlighting.test.ts` 7 个用例；`npm run typecheck`、website build、`lint:types`、`lint:boundaries`、`lint:module-boundaries` 通过。第 5 批兼容材料退役已完成；剩余为 Story D 第 4 批 legacy tests/fixtures 迁移。
3. **`src/defuddle.ts` facade 删除**。状态：`implemented`（第 3 批）。依赖：第 1、2 批。生产接线：`src/defuddle.ts` 本体已删除（生产路径零 import，`src/node.ts` 早已无其导出残留，仅余注释已更新）；两个历史测试 helper 本体也已删除，不能作为生产入口或新测试依赖；compat harness/rollback 材料已在第 5 批退役。专属验收：`rg "src/defuddle"` 生产代码零命中（仅注释性历史说明），`tests/contract/package-exports.test.ts` 新增静态断言（`src/defuddle.ts` 不存在、`src/**` 零 import 旧 facade、`dist/defuddle.*` 不再发布），typecheck、`lint:types`、`lint:module-boundaries` 通过。
4. **legacy tests/fixtures 迁移或删除**。依赖：第 1、3 批。接线位置：未迁移的根目录/integration/unit legacy fixture。专属验收：等价 canonical/golden 门禁先落地再删旧断言。状态：`in-progress`（第 4 批 a/b 组及 extractor-stage integration 已完成）：`tests/contract` 中 handler、media、math、code、live DOM、exporter entrypoint、family switch 和 canonical attempt fallback 已迁移到真实公共入口或 canonical application boundary；`extractor-options`、fixture/intermediate golden、性能/schema fallback、平台 adapter 和 `tests/integration/extractor-stage-contracts.test.ts` 已清零现役 legacy helper import。静态 contract `tests/contract/no-legacy-test-helpers.test.ts` 继续禁止 `src/` 与现役 contract tests 导入已删除的 helper 路径。剩余：其他 legacy tests/fixtures。
5. **旧 compatibility harness/gates 删除**。状态：`implemented`（第 5 批）。依赖：前四批的生产接线已完成；第 4 批剩余的测试 helper 迁移不再阻塞生产退役。已删除旧 Markdown compatibility gate、dual-run diff、legacy/new migration rollback flag、migration harness 与旧 release compatibility report；`scripts/release/clean-install-smoke.mjs` 中遗留死分支同步删除。专属验收：`tests/contract/rfc-6201-legacy-compat-material.test.ts` 5/5、定向 release/boundary/contract 32/32、`release:check`、`release:drill`、clean-install smoke、typecheck、全部 lint 门禁通过。正常候选版本 release rollback drill 保留，不属于迁移回滚材料。
6. **死的 legacy math facade 删除**。状态：`implemented`（第 6 批）。审计确认 `src/elements/math.ts`、`math.core.ts`、`math.full.ts`（含 `mathRules`/`createCleanMathEl`）无任何生产消费者：math family recover 已由 `src/handlers/math/` + `src/stages/recover/math.ts` 承担，三文件不在 package exports，唯一外部引用是 vitest 的旧 `./elements/math` alias。已整体删除（无转发壳/兼容别名），同步移除 vitest alias。后续批次（RFC-6201 math legacy 边界收口）进一步删除了 `src/elements/math.base.ts` 本体：审计确认其仅存两个生产消费者——`src/stages/recover/math.ts` 使用 `wrapRawLatexDelimiters`、`src/removals/small-images.ts` 使用 `LOOKS_LIKE_LATEX_RE`；`wrapRawLatexDelimiters` 及其 raw-delimiter-wapping 专属私有依赖已逐字迁入 `src/stages/recover/raw-latex.ts`（行为不变），`LOOKS_LIKE_LATEX_RE` 已收回为 `src/removals/small-images.ts` 的 removal-local 常量，其余导出（MathML 重建、LaTeX 图片提取、mathSelectors 等）零生产消费者、随模块删除，现役 `src/handlers/math/` 独立实现未受影响。专属验收：`tests/contract/legacy-math-facade-retirement.test.ts`（fail-closed 锁定旧 facade 与 `math.base` 不存在、生产 `src` 零引用、配置无悬挂路径，并锁定 raw-latex 位于 recover stage、small-images 持有本地 LaTeX alt 常量），math family 定向 contract（family-switch / evidence / handler）与 typecheck/lint 通过。

## 第 4 批 b 组更正（2026-09-24）

media 不再是“暂无 canonical 等价”的 pending 项。`tests/media-removal.test.ts` 已迁移为 canonical media contract，`ProfileMediaNode` 明确承载 video/source/poster/controls；HTML 保留闭集结构，CommonMark/GFM/Obsidian 返回显式 media degradation，plain 返回可读文本并发出 `plain-text/media-fallback`，危险 source 候选逐项 fail-closed。media 专项验收为 `tests/contract/media-profile-contract.test.ts` 7/7、`tests/media-removal.test.ts` 1/1、behavior/capability gates 18/18。第 4 批剩余范围是其他 legacy tests/fixtures。

## 统一完成条件

- 每个 Story 的专属测试和共同回归通过。
- RFC-6201 的四大 contract 在代码、测试和文档中只有一个定义。
- 旧兼容材料只保留为明确标记的历史文档，不再进入生产或 release gate。
