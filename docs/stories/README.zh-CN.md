# HTML2What Story 索引

> 状态以[2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)及其顶部“后续验收覆盖（2026-09-27）”为准。RFC-6201 及其 A-D Story pack 已于 2026-09-27 最终收口（`implemented`）；RFC-6301 为已完成的治理性文档收口；历史 RFC Story pack 仅保留依赖和证据索引。
>
> Story 继承父 RFC、PRD、[架构](../architecture.zh-CN.md)与[工程硬约束](../engineering-constraints.zh-CN.md)。Story 完成不代表 RFC 完成；RFC-6201 的 A/B/C/D 全部验收后才能进入 RFC 的实现验收，其他 RFC 按各自 Story pack 的完成条件执行。

当前状态审计见 [2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)，其中“规划命运归档”小节给出每个 Story pack 的唯一命运分类（keep / merge / deferred / superseded）；历史 Story pack 继承父 RFC 的命运分类，merge 线并入 RFC-6201 backlog 后不再作为独立执行线。历史 Story 的实现记录与正式接受状态分开维护。

状态以规划审计为准：`deferred` 表示暂缓并等待新契约；`in-progress` 表示有局部实现但父级未闭合；`implemented` 表示专属验收完成；`superseded` 表示历史目标被替代；`planned` 表示尚未开始。Story pack 不重复维护独立总状态；未在单个 Story 文件顶部标注状态的 pack 直接继承审计矩阵，正文中的“已实现/已验收”只表示该 Story 的历史证据，不改变父 RFC 当前状态。

## 当前收口主线

| RFC | Story pack | 状态 | 说明 |
| --- | --- | --- | --- |
| RFC-6201 | [四大契约收口与 legacy 编排迁移](stories-6201-engine-contract-closeout.zh-CN.md) | `implemented`（A/B/C/D 均已完成，2026-09-27 最终收口） | A：契约与 golden；B：canonical IR/session；C：五阶段接线；D：删除 legacy runtime 和门禁 |
| RFC-6301 | [文档收口与漂移治理](stories-6301-document-drift-closeout.zh-CN.md) | `implemented`（仅文档证据） | 治理性 A/B/C：状态矩阵盘点、漂移修正与链接验证、交接快照；不产生代码批次 |

## Story 定义

一个 Story 必须同时满足：

1. 单一交付物：一个契约、一个纯实现、一个迁移切换或一个门禁。
2. 边界明确：列出当前代码锚点、目标模块、允许依赖与禁止依赖。
3. 可单独合并：前置 Story 完成后，本 Story 不依赖未提交的半成品。
4. 可观察验收：至少有一项专属自动化测试，并说明需要保持的现有回归。
5. 可回滚：不得在同一 Story 混合机械迁移和有意行为变化。

## 现有代码判定依据

本次拆分不是按理想目录凭空切割，而是依据当前职责聚集和测试资产：

> 下方旧阶段描述保留为迁移历史证据；其中关于两个入口均位于 `normalize/pipeline.ts` 的表述已被 2026-09-25 勘误覆盖。现役所有权以紧随其后的勘误条目、RFC-6201、提交 `514a7ca` 及 normalize pipeline dissolution 批次为准。

- 生产 legacy 编排职责已分布在 `src/application/extraction-session.ts`（RFC-6201 Story B 已完成显式 `AttemptPolicy`/`SourceFallbackPolicy` 与 schema fallback document contract，session 不再交换 working document）、`src/stages/ports.ts` 和 `src/stages/normalize/stage.ts`（原 `src/standardize.ts` 与旧 `src/stages/normalize/pipeline.ts` 均已删除，编排函数现为 `normalizeContent`/`normalizeExtractorOutput`）；其中 role-based block/list 规则已迁入 `src/stages/normalize/blocks.ts`，heading title normalization 已迁入 `src/stages/normalize/headings.ts`（`standardizeHeadingTitles`），divider 清理（`removeOrphanedDividers`）与注释清理（`removeHtmlComments`）已迁入 `src/stages/normalize/cleanup.ts`，空白标准化（`standardizeSpaces`）已迁入 `src/stages/normalize/whitespace.ts`，尾部 heading 清理（`removeTrailingHeadings`）已在 `src/stages/normalize/headings.ts` 完成局部遍历替换（fail-closed 证据 `tests/contract/trailing-heading-normalize-stage.test.ts`），空元素清理（`removeEmptyElements`，显式 debug 参数，fail-closed 证据 `tests/contract/remove-empty-elements-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/cleanup.ts`，br 清理（`stripExtraBrElements`，显式 debug 参数，fail-closed 证据 `tests/contract/strip-extra-br-normalize-stage.test.ts`）亦已迁入同一 cleanup 模块，空行清理（`removeEmptyLines`，显式 debug 参数，fail-closed 证据 `tests/contract/remove-empty-lines-normalize-stage.test.ts`）亦已迁入 whitespace 模块，自定义元素清理（`replaceCustomElements`，逆序处理带连字符的非-inline、非-SVG 元素，显式 debug 参数，fail-closed 证据 `tests/contract/replace-custom-elements-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/custom-elements.ts`，layout table 解包（`unwrapLayoutTables`，显式 debug 参数，fail-closed 证据 `tests/contract/unwrap-layout-tables-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/tables.ts`，bare span 解包（`unwrapBareSpans`，显式 debug 参数，fail-closed 证据 `tests/contract/unwrap-bare-spans-normalize-stage.test.ts`）亦已迁入 spans 模块，drop cap 合并（`standardizeDropCaps`，显式 debug 参数，模块私有 unwrap helper，fail-closed 证据 `tests/contract/standardize-drop-caps-normalize-stage.test.ts`）亦已迁入同一 spans 模块，属性剥离（`stripUnwantedAttributes` 与 helper `filterExtractorClasses`，显式 debug 参数，fail-closed 证据 `tests/contract/strip-unwanted-attributes-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/attributes.ts`，SVG 颜色解析（`resolveSvgColors` 与 SVG fallback helpers `hasStyleProp`/`applySvgFallbackStyles`/`resolveTailwindClasses`，不涉及模块级 debug 状态，fail-closed 证据 `tests/contract/resolve-svg-colors-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/svg.ts`，元素标准化主函数（`standardizeElements` 与私有规则组合 `ELEMENT_STANDARDIZATION_RULES`，显式 debug 参数，fail-closed 证据 `tests/contract/standardize-elements-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/elements.ts`，wrapper 展平（`flattenWrapperElements` 与其私有 helpers，显式 debug 参数，`Date.now` 计时与 `flattenWrapperElements[1]/[2]` 步骤时序不变，fail-closed 证据 `tests/contract/flatten-wrappers-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/flatten.ts`（边界迁移而非算法替换），特殊链接处理（`unwrapSpecialLinks` 与其私有 helper `unwrapElement`，显式 `doc` 参数，fail-closed 证据 `tests/contract/unwrap-special-links-normalize-stage.test.ts`）亦已迁入 `src/stages/normalize/links.ts`（边界迁移而非算法替换，算法本体待后续替换）。`src/defuddle.ts` facade 与历史测试 helper 已删除。RFC-6201 Story C/D 增量：normalize 编排已直接归属 `src/stages/normalize/stage.ts`，旧 pipeline 壳已删除；normalize-stage 只向内依赖，步骤顺序与 `normalizeContent`/`normalizeExtractorOutput` 语义保持不变。该批次只完成编排边界，不代表剩余算法本体完成。
- 当前所有权勘误（2026-09-25，后续复核）：`normalizeContent` 编排已归属 `src/stages/normalize/stage.ts`，旧 `src/stages/normalize/pipeline.ts` 已整体删除（normalize pipeline dissolution 批次，专属 fail-closed 证据 `tests/contract/normalize-pipeline-dissolution.test.ts`）；`normalizeExtractorOutput` 与 `sanitizeExtractorHtml` 由 `src/stages/normalize/extractor-output.ts` 拥有（提交 `514a7ca` 及 50/50 normalize contract）。同批事实：`src/application/extraction-session.ts` 已收窄至约 270 行，`src/stages/ports.ts` 约 340 行，均为 legacy DOM 步骤接线层而非算法归属；`src/removals/` 目录已整体不存在，content-patterns/scoring/small-images/hidden/selectors/metadata-block 全部归属对应 stage 边界。
- `src/stages/normalize/footnotes.ts`（已从 `src/elements/footnotes.ts` 迁入 normalize-stage 边界，算法本体待后续替换）、`src/stages/normalize/headings.ts`（已从 `src/elements/headings.ts` 迁入 normalize-stage 边界，heading title normalization 亦已迁入为 `standardizeHeadingTitles`，fail-closed 证据 `tests/contract/heading-normalize-stage.test.ts`，尾部 heading 清理（`removeTrailingHeadings`）亦已迁入其中，算法本体待后续替换）、`src/stages/normalize/images.ts`（已从 `src/elements/images.ts` 迁入 normalize-stage 边界，算法本体待后续替换）、`src/stages/normalize/blocks.ts`（role-based block/list 规则已迁入，算法本体待后续替换）、`src/stages/normalize/links.ts`（特殊链接处理 `unwrapSpecialLinks` 与其私有 helper `unwrapElement` 已迁入，算法本体待后续替换）、`src/stages/filter/content-patterns.ts`（原 `src/removals/content-patterns.ts`，`src/removals/` 已整体删除）仍是较大的语义/过滤模块；它们可以迁移为 handler 或 filter bounded context，但必须通过新 Profile contract 验收。
- 当前事实勘误（2026-09-25）：上方历史清单中 `removeTrailingHeadings` 的“算法本体待后续替换”已被本轮局部遍历替换取代；现役证据为 `tests/contract/trailing-heading-normalize-stage.test.ts`，Node/JSDOM 均为 12/12。
- exporter 已拆到 `src/exporters/`，Profile 和 validator 已拆到 `src/profile/`；不要重新引入单一 `markdown.ts` 或 DOM-to-string 中间真相。
- `src/extractor-registry.ts` 管理 `src/extractors/*`（26 个 concrete extractor，外加抽象对话基座 `_conversation.ts` 与 extractor-local `conversation-contracts.ts`）；全部 concrete extractor 已直接实现闭合 `SourceExtractor` 结构契约（`BaseExtractor`/`_base.ts` 已删除），现有 `contentSelector`、`contentHtml` 与 async API 路径行为不同；因此先建立 SourceDocument，再分批迁移平台。
- 现有 209 个 HTML fixture；现行行为基线为 `tests/contract/hard-fork-full-manifest.test.ts` 锁定的 `tests/golden/hard-fork/full-manifest.json` 全量 manifest（209 fixture × 5 exporter），math、code、footnote、security、no-mutate、debug、async extractor、linkedom/JSDOM 测试继续提供可直接复用的回归门禁。旧 fixture runner 与 canonical/intermediate golden 已随 RFC-6201 Story D 退役；历史 Markdown expected（`tests/expected/**`）是非活动历史材料与后续清理候选，不是硬分叉验收基线。

## 目标模块边界

以下路径是迁移目标，不表示当前已经存在：

| 目标模块 | 当前主要锚点 | 职责 | 禁止反向依赖 |
| --- | --- | --- | --- |
| `src/core/input/` | `src/application/extraction-session.ts`、`src/node.ts` | 输入、context、所有权 | exporters、站点 extractor |
| `src/core/pipeline/` | `src/core/pipeline/orchestrator.ts`、`src/application/extraction-session.ts` | 阶段契约与 orchestrator | 具体 handler、站点规则 |
| `src/dom/` | `src/utils/dom.ts`、`src/utils/linkedom-compat.ts` | DOM port 与 adapter | Profile、exporter |
| `src/stages/find/` | `findMainContent` | 正文定位 | exporter |
| `src/stages/recover/` | `src/stages/recover/*`、`src/handlers/*` | 过滤前语义恢复 | exporter |
| `src/stages/filter/` | `src/stages/filter/*` | 杂讯过滤 | Profile renderer |
| `src/stages/normalize/` | 原 `src/standardize.ts`（已删除；编排归 `normalize/stage.ts`，旧 `normalize/pipeline.ts` 亦已删除） | 最后一道 DOM-facing 边界，将过滤结果坍塌为 Profile | source、exporter |
| `src/profile/` | `src/types.ts`、目标行为表 | DOM-free schema、validator、behavior 与纯安全策略 | DOM、source、exporter 具体格式 |
| `src/diagnostics/` | debug/profile 零散逻辑 | diagnostics、provenance、质量聚合 | DOM 实现 |
| `src/sources/` | `src/sources/contracts.ts`、`execution.ts`、`extractor-stage.ts`、`src/extractors/*` | source ports/adapters | exporter |
| `src/handlers/` | `src/handlers/*`、`src/stages/recover/*` | 已发布规范化能力 | 远程代码、宿主 API |
| `src/rules/` | `src/rules/schema/*`、`compiler/*`、`runtime/*` | schema、compiler、index、官方数据 | exporter |
| `src/exporters/` | `src/exporters/{commonmark,gfm,obsidian,html,plain-text}/*`、`contracts.ts` | Profile 到格式 | DOM、source、rules |
| `src/public/` | `src/public/index.ts`、`src/public/read.ts`、`src/public/node.ts`、`src/public/browser.ts` | 历史公共 adapter 实现；现役宿主入口统一到 `src/api/*` | 内部深路径泄漏 |

依赖方向：

```text
public adapters -> core pipeline -> ports/contracts
DOM/source/rule/handler adapters -> ports/contracts
normalize -> profile + diagnostics -> exporters
```

Profile、diagnostics 聚合、规则编译器和 exporters 必须 DOM-free。DOM-facing 模块只能通过 `src/dom/` 的窄 port 操作树。

## 测试层级

- `tests/unit/`：纯 contract、schema、validator、compiler、renderer。
- `tests/contract/`：DOM adapter、source adapter、handler、exporter、公共 API。
- `tests/integration/`：阶段组合、双轨迁移、包消费。
- `tests/fixtures/` + `tests/golden/hard-fork/`：真实页面回归；行为门禁为 `tests/contract/hard-fork-full-manifest.test.ts` 与 hard-fork golden，旧 fixture runner 已退役，`tests/expected/**` Markdown 文件仅为非活动历史材料。
- linkedom/JSDOM：DOM-facing Story 必须双后端；关键输入所有权和浏览器行为增加真实浏览器契约测试。

## Story Pack 索引

### P2（9 packs / 27 Stories）

- [RFC-2101 Stories](stories-2101-read-input-context.zh-CN.md)
- [RFC-2102 Stories](stories-2102-immutable-dom-clone.zh-CN.md)
- [RFC-2103 Stories](stories-2103-document-preparation.zh-CN.md)
- [RFC-2201 Stories](stories-2201-stage-contracts.zh-CN.md)
- [RFC-2202 Stories](stories-2202-orchestrator-state-machine.zh-CN.md)
- [RFC-2203 Stories](stories-2203-stage-observability.zh-CN.md)
- [RFC-2301 Stories](stories-2301-exporter-port.zh-CN.md)
- [RFC-2302 Stories](stories-2302-legacy-markdown-extraction.zh-CN.md)
- [RFC-2401 Stories](stories-2401-engine-takeover-and-legacy-retirement.zh-CN.md)（`superseded`）

### P3（9 packs / 27 Stories）

- [RFC-3101 Stories](stories-3101-profile-node-algebra.zh-CN.md)
- [RFC-3102 Stories](stories-3102-document-resources-references.zh-CN.md)
- [RFC-3103 Stories](stories-3103-profile-validator-versioning.zh-CN.md)
- [RFC-3201 Stories](stories-3201-profile-behavior-registry.zh-CN.md)
- [RFC-3202 Stories](stories-3202-canonicalizer.zh-CN.md)
- [RFC-3203 Stories](stories-3203-defined-fallback-sanitization.zh-CN.md)
- [RFC-3301 Stories](stories-3301-diagnostic-taxonomy.zh-CN.md)
- [RFC-3302 Stories](stories-3302-provenance-model.zh-CN.md)
- [RFC-3303 Stories](stories-3303-recovery-quality-privacy.zh-CN.md)

### P4（15 packs / 45 Stories）

- [RFC-4101 Stories](stories-4101-source-document-contract.zh-CN.md)
- [RFC-4102 Stories](stories-4102-source-adapter-selection.zh-CN.md)
- [RFC-4103 Stories](stories-4103-source-security-test-harness.zh-CN.md)
- [RFC-4201 Stories](stories-4201-handler-abi.zh-CN.md)
- [RFC-4202 Stories](stories-4202-handler-registry-validation.zh-CN.md)
- [RFC-4203 Stories](stories-4203-handler-scheduling-idempotency.zh-CN.md)
- [RFC-4301 Stories](stories-4301-rule-schema-packaging.zh-CN.md)
- [RFC-4302 Stories](stories-4302-rule-compiler-validation.zh-CN.md)
- [RFC-4303 Stories](stories-4303-runtime-rule-index.zh-CN.md)
- [RFC-4401 Stories](stories-4401-family-migration-harness.zh-CN.md)（`superseded`）
- [RFC-4402 Stories](stories-4402-math-family.zh-CN.md)
- [RFC-4403 Stories](stories-4403-code-family.zh-CN.md)
- [RFC-4404 Stories](stories-4404-media-family.zh-CN.md)
- [RFC-4405 Stories](stories-4405-footnote-callout-family.zh-CN.md)
- [RFC-4406 Stories](stories-4406-platform-extractor-migration.zh-CN.md)（`superseded`）

### P5（11 packs / 33 Stories）

- [RFC-5101 Stories](stories-5101-exporter-contract.zh-CN.md)
- [RFC-5102 Stories](stories-5102-legacy-markdown-renderer.zh-CN.md)（`superseded`）
- [RFC-5103 Stories](stories-5103-markdown-compatibility-freeze.zh-CN.md)（`superseded`）
- [RFC-5201 Stories](stories-5201-exporter-capability-matrix.zh-CN.md)
- [RFC-5202 Stories](stories-5202-commonmark-gfm-exporters.zh-CN.md)
- [RFC-5203 Stories](stories-5203-obsidian-exporter.zh-CN.md)
- [RFC-5204 Stories](stories-5204-html-plain-exporters.zh-CN.md)
- [RFC-5301 Stories](stories-5301-public-api-error-model.zh-CN.md)
- [RFC-5302 Stories](stories-5302-package-layout-build-targets.zh-CN.md)
- [RFC-5303 Stories](stories-5303-version-compatibility-policy.zh-CN.md)（`superseded`）
- [RFC-5304 Stories](stories-5304-release-governance.zh-CN.md)

### P6（3 packs / 11 Stories）

- [RFC-6101 Stories](stories-6101-hard-fork-new-engine.zh-CN.md)
- [RFC-6201 Stories](stories-6201-engine-contract-closeout.zh-CN.md)
- [RFC-6301 Stories](stories-6301-document-drift-closeout.zh-CN.md)（治理性，仅文档证据）

### P7（1 pack / 3 Stories）

- [RFC-7101 Stories](stories-7101-canonical-entrypoint-consolidation.zh-CN.md)（`implemented`，A/B/C 均完成，2026-09-27 随 P7.1 收口）

### P8（3 packs / 9 Stories）

- [RFC-7201 Stories](stories-7201-application-runtime-shell-retirement.zh-CN.md)（`implemented`：A runtime record/preparation，B host 迁移，C 删除 `ExtractionSession` 与收口；独立 residual，不重开 RFC-6201）
- [RFC-7301 Stories](stories-7301-orchestrator-policy-shell-retirement.zh-CN.md)（`implemented`：已删除未被生产使用的 policy wrapper，保留固定五阶段 runner）
- [RFC-7401 Stories](stories-7401-canonical-stage-injection-shrink.zh-CN.md)（`implemented`：删除无生产调用者的五个 stage factory 注入，仅保留窄 runner seam）

## 完成门禁

- Story A/B/C 分别合并并通过专属测试；禁止只在 RFC 结束时补测。
- 新测试文件可以在实施时按现有 Vitest 布局微调名称，但测试意图和边界不得弱化。
- 每个 DOM-facing Story 至少跑 `npm test` 与 `npm run test:jsdom` 的相关子集。
- 对已迁移并纳入 hard-fork golden 基线的行为保持型 Story，必须保持 `tests/golden/hard-fork/full-manifest.json` 对应 digest 零 diff；旧 fixture/intermediate 活动 gate 已随 RFC-6201 Story D 退役并留有 fail-closed 证据，不作为验收基线，禁止通过修改旧 expected 文件消除差异。
- 所有 Story 均受禁止 `any`、`noUncheckedIndexedAccess` 和 import boundary 门禁约束。
