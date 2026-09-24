# RFC-6201：新引擎四大契约收口与 legacy 编排迁移

状态：`in-progress`  | 父 PRD：[P6.1](../prd/p6-1-hard-fork-new-engine.zh-CN.md)  | 接替：RFC-6101 未收口的内部运行时范围

Story 拆分：[RFC-6201 Story pack](../stories/stories-6201-engine-contract-closeout.zh-CN.md)

## 1. 决策摘要

硬分叉的公共边界已经切换，但当前生产管线仍以 legacy extraction/session/stage adapter 语义完成主要工作。本 RFC 将剩余工作定义为一次内部契约迁移，不恢复任何上游或历史兼容承诺。

目标拓扑：

```text
public adapter
  -> read(input, options)
  -> SourceDocument
  -> find -> recover -> filter -> normalize
  -> ValidatedDocumentProfile
  -> exportDocument(profile, options)
```

`DefuddleResponse`、旧 extractor response、旧 selector/retry 兼容语义不属于目标拓扑。

## 2. 四个核心公共契约

### 2.1 Public API contract

现役公共入口只有：

```ts
read(input: ReadInput, options?: ReadOptions): Promise<ReadResult>
exportDocument(profile: ValidatedDocumentProfile, options: ExportOptions): ExportResult
```

要求：

- root/browser/node/hardfork 入口只暴露新 API 和公共类型。
- success/lossy/failure union 是唯一结果模型。
- 旧 `Defuddle`、default class、`compat`、`full`、旧 option alias 不提供运行时恢复路径。
- `read` 不向调用方暴露 `DefuddleResponse` 或 DOM 中间结果。

### 2.2 Profile contract

Profile 是 exporter 和下游的唯一文档真相：

```ts
interface ValidatedDocumentProfile {
  schemaVersion: string
  metadata: DocumentMetadata
  content: ProfileNode
  resources: Resource[]
  diagnostics: Diagnostic[]
  provenance: Provenance[]
}
```

要求：

- schema/version、节点、资源、引用和属性使用闭集定义。
- validator 对缺失版本、旧 response、旧 ABI、未知字段 fail closed。
- canonicalizer 负责 DOM/SourceDocument 到 Profile 的唯一转换。
- 每个新语义必须同步行为表、validator、exporter capability 和 golden。

### 2.3 Source contract

所有 HTML、DOM、站点 extractor 和异步 API 结果必须先归一为 `SourceDocument`，再进入五阶段管线。

要求：

- source adapter 负责输入所有权、clone、URL、权限、完整性和失败策略。
- adapter 只能返回 `SourceDocument` 或结构化 source failure。
- selector、content HTML、API payload 不能作为 application response 在层间传递。
- API/站点 adapter 失败时按显式 policy 回退 DOM，不隐式回退到 legacy extractor pipeline。

### 2.4 Exporter contract

exporter 只接受 `ValidatedDocumentProfile`，不访问原网页 DOM、规则订阅或用户记忆。

要求：

- 格式闭集为 `commonmark`、`gfm`、`obsidian`、`html`、`plain`。
- 输出为 success/lossy/failure union。
- capability matrix 明确 `exact`、`approximate`、`unsupported`。
- 每一种不可无损表达的节点都必须有显式 degradation 和 diagnostics。
- exporter golden 只以新 Profile 为基线，不再复用旧 Markdown 字节兼容基线。

## 3. 内部迁移决策

### 3.1 Canonical IR 取代 legacy response

当前：

```text
legacy DOM processing -> DefuddleResponse -> Profile
```

目标：

```text
SourceDocument -> canonical extraction IR -> Profile
```

`DefuddleResponse` 不得继续作为 stage export port 的输出，也不得由 application 层组装后再转换成 Profile。

### 3.2 ExtractionSession 只保留基础设施职责

保留：clone、input ownership、cancellation、diagnostics、timing、attempt lifecycle。

迁出或删除：旧 metadata schema、fallback body、旧 selector retry、hidden/partial/low-score 兼容 retry、legacy response assembly。

如果某种重试仍属于产品能力，必须成为显式 source/discovery/recovery policy，并拥有独立 contract test。

### 3.3 五阶段直接连接新 contract

`src/core/pipeline/orchestrator.ts` 可以继续作为调度基础设施，但 `src/stages/ports.ts` 不得继续把旧 DOM 算法和 `DefuddleResponse` 包装成新阶段。

五阶段必须只传递明确的阶段对象：

```text
find -> LocatedContent
recover -> RecoveredContent
filter -> FilteredContent
normalize -> ValidatedDocumentProfile
export -> ExportResult
```

### 3.4 旧门禁只保留安全和契约门禁

保留：输入校验、DOM ownership、sanitizer、validator、稳定错误模型、确定性和安全测试。

删除：legacy Markdown compatibility gate、旧 Profile/handler compatibility gate、dual-run diff、rollback flag、migration harness 和旧 release compatibility report。

## 4. Story 顺序与验收

### Story A：冻结四大 contract 与新 golden（`implemented`）

- 定稿 Public API、Profile、SourceDocument、Exporter 类型。
- 为旧输入建立 fail-closed contract tests。
- 建立 Profile/exporter golden manifest。

验收证据：`tests/contract/rfc-6201-contract.test.ts`、`tests/contract/hard-fork-contract.test.ts`、`tests/contract/hard-fork-golden.test.ts`；验收当时定向 27/27，全量 150 个测试文件 / 1227 个测试，typecheck 与 release checks 通过。

### Story B：建立 canonical IR 并迁移 ExtractionSession（`in-progress`）

- 让 source/extractor 只产出新 IR。
- 从 session 和 application 中移除 `DefuddleResponse` 组装。
- 将保留的 retry 改为显式 policy。

当前进度：hard-fork `read` 已切换到 `CanonicalExtractionResult` 边界；同步 `ExtractionSession.runAttemptCanonical()` 的空文档与异常分支已直接构造 `CanonicalStageExport`（`src/application/canonical-attempt-fallbacks.ts`）；同步/异步 extractor、retry policy 已使用 canonical stage 结果；ConversationExtractor 临时文档清理已先改走 canonical session，且本轮增量已进一步删除 ExtractionSession 重入：`src/extractors/_conversation.ts` 不再 import application/extraction-session，不再创建 scratch document，直接以生成的对话 HTML 作为 `SourceExtractorOutput` 返回，`variables.wordCount` 改用共享 utility `countHtmlWords`（`src/utils.ts`，ExtractionSession 同步复用，无第二份 regex 实现）；清洗归属保持在主 application 提取路径（`_sanitizeExtractorHtml`/`buildSourceExtractorCanonical`），未新增兼容 wrapper，fail-closed 证据 `tests/conversation-canonical-session.test.ts`（零 session 导入/重入、canonical 字段/字数/metadata/空对话行为、无 scratch document），golden 差异已在 `docs/generated/release/golden-explanations.json` 登记；公共 `src/public/read.ts` 也已脱离 `Defuddle` facade 与 `DefuddleResponse`，改经 `createApplicationExtraction` / `extractCanonicalAsync`。RFC-6201 Story D 第 1 批已完成：ExtractionSession 已删除 `runAttempt()`、session-level legacy projection、旧 response assembly 与 async compatibility wrapper；application projection 也已删除。RFC-6201 Story D 第 3 批已完成：`src/defuddle.ts` legacy facade 已从生产删除（生产路径零 import，历史 helper 本体也已删除，package exports 契约测试锁定 `src/**` 零 import 旧 facade 且 `dist/defuddle.*` 不再发布）。RFC-6201 Story D 第 5 批已完成：旧 compatibility/migration/legacy-new rollback 材料及其 release 接线已删除，并由 `tests/contract/rfc-6201-legacy-compat-material.test.ts` 锁定；正常候选版本 release rollback drill 保留。第 4 批已清零现役测试 helper import；source stage adapter 已迁入 `src/sources/extractor-stage.ts`，runtime 已冻结 `SourceExtractorOutput` 与 `SourceExtractorOptions` 结构契约，concrete registry 依赖已隔离到 `src/sources/extractor-registry-provider.ts` 并由 `tests/contract/legacy-extractor-runtime-provider.test.ts` 锁定（runner 已改名为 `src/sources/extractor-runner.ts`，concrete registry/BaseExtractor 仍由 source-local provider 隔离，legacy extractor 算法尚未替换）；`BaseExtractor` 与全部现役 concrete extractor 已改用 `SourceExtractorOutput`，并由 `tests/contract/base-extractor-contract.test.ts` 锁定不再从旧 extractor 类型模块导入结果类型。source stage 分类已进一步收口（RFC-6201）：`src/sources/extractor-stage.ts` 的三分类 legacy 判别（selector / selector-miss fallback / html）已坍缩为二值 source stage contract（`selector` 携带 `matched` 布尔标志 / `html`），并删除了生产零消费的 legacy `diagnostics` 数组（`legacy-extractor-selector`/`legacy-extractor-selector-miss`/`legacy-extractor-html` 诊断码不再产生）；session 对 selector 命中与可恢复 miss 的运行时行为、失败策略与公共 `read` 语义不变，`tests/integration/extractor-stage-contracts.test.ts` 的单元级与集成级 contract 已同步更新并补充非法 selector 传播用例。当前未完成范围是 concrete extractor 的 legacy runtime 实现、五阶段内部其余 legacy DOM 算法（旧 callout 算法 `src/elements/callouts.ts` 已删除：零消费验证后整体移除，无转发壳/兼容别名，fail-closed 证据 `tests/contract/legacy-callout-retirement.test.ts`；现役 `src/stages/recover/callouts.ts` + `src/handlers/callouts/` 承担 callout recover 行为）、normalize/pipeline 内的 legacy 算法本体（standardize 编排壳已删除，见 Story C/D 增量）与其他 legacy tests/fixtures。media family 已完成 canonical Profile、HTML 保真输出、CommonMark/GFM/Obsidian 显式降级、plain diagnostic 和 unsafe-source fail-closed 验收。旧 extractor 类型模块 `src/types/extractors.ts` 已整体删除（`in-progress` 状态不变）：`ConversationMessage`/`ConversationMetadata`/`Footnote` 三个对话业务类型已迁移到 extractor-local contract `src/extractors/conversation-contracts.ts`（不进入 Profile 或 `src/sources/contracts`），`ExtractorResult`/`ExtractorVariables`/`ExtractedContent` 不再存在，测试中仅为返回值形状的使用已改用 `SourceExtractorOutput`；`tests/contract/base-extractor-contract.test.ts` 已改为 fail-closed 断言旧模块不存在、生产 `src` 零导入、对话 contract 可导入且全部现役 extractor 不再引用旧路径。旧 math facade（`src/elements/math.ts`、`math.core.ts`、`math.full.ts`，含 `mathRules`/`createCleanMathEl`）已删除：审计确认零生产消费者、不在 package exports，且 math family recover 已由 `src/handlers/math/` + `src/stages/recover/math.ts` 承担，`src/elements/math.base.ts` 已随后续批次删除——`wrapRawLatexDelimiters` 及其私有依赖逐字迁入 `src/stages/recover/raw-latex.ts`、`LOOKS_LIKE_LATEX_RE` 收回 `src/removals/small-images.ts` 本地常量，vitest 的旧 `./elements/math` alias 已移除，fail-closed 证据 `tests/contract/legacy-math-facade-retirement.test.ts`（锁定三个旧 facade 不存在、生产零引用、无悬挂 alias，并锁定 raw-latex recover 接线与 small-image 本地 LaTeX alt 常量）。RFC-6201 增量：`standardize` 兼容门禁已删除——公共 `DefuddleOptions` 与 pipeline 默认值（`DEFAULT_PARSE_OPTIONS`）不再声明/播种 `standardize`，canonical recover/normalize 路径固定执行，无兼容 alias。RFC-6201 registry structural boundary 增量（Story B/D，本轮）：`src/sources/contracts.ts` 新增 source-owned 结构契约 `SourceExtractor` / `SourceExtractorConstructor`（闭集成员：`canExtract`、`canExtractAsync`、`prefersAsync`、`extract`、`extractAsync`、`constructor.name`；构造参数与 `SourceExtractorOptions`/`SourceExtractorOutput` 对齐），`src/sources/extractor-runner.ts` 的 `ExtractorHandle` 改为该契约的类型别名（不再重复定义接口）；`src/extractor-registry.ts` 不再 import `BaseExtractor`/`ExtractorOptions`，注册、查找与谓词类型全部改用 source 结构契约，行为、注册顺序、错误语义与构造参数完全不变，具体 extractor 仍通过 `BaseExtractor` 实现该结构；`src/extractors/_base.ts` 的 `ExtractorOptions` 改为 `SourceExtractorOptions` 的受控类型引用（不再存在第二份 options 契约）。fail-closed 证据 `tests/contract/rfc-6201-registry-structural-contract.test.ts`（锁定 registry 零 `_base`/`BaseExtractor` 引用、结构契约闭集成员、runner/provider 不暴露 `BaseExtractor`）。这只是 registry 边界收口：`BaseExtractor` 本体与 concrete extractor 算法迁移仍 in-progress，Story B/D 未完成。

### Story C：让五阶段直接使用新 contract（`in-progress`）

- 收窄 stage ports 输入输出。
- 删除旧 DOM/response adapter 依赖。
- 保持 retry、cancellation、observer、timing 等基础设施语义可观测。

当前进度：export port 已输出 `CanonicalStageExport`，不再 import 或构造 `DefuddleResponse`；五阶段输入已迁移到 DOM-free 闭集 `CanonicalStageInputMetadata` 与阶段专用 `CanonicalStageOptions`（`src/stages/canonical-input.ts`，`pageMetaTags` 依赖已移出 stage port，封面图升级改经 `CoverImageUpgradeBridge` 回写）。`ExtractionSession` 的 metadata cache 也已收窄为 stage 所需七字段 snapshot，不再以 `DefuddleMetadata` 作为 session contract。CLI 与 website worker 生产路径也已改为 `read -> ValidatedDocumentProfile -> exportDocument`，CLI/website 的 JSON、HTML、Markdown 和 frontmatter 均只接受 canonical profile/claims；website playground 直接调用同一 DOM-free exporter，不再手写第二套 Profile renderer。其余阶段仍复用 legacy DOM 算法，source runtime 的 concrete registry 已迁入独立 provider，normalize port 现由 `StageHost.normalizeContent` 能力接线（编排位于 `src/stages/normalize/pipeline.ts`，旧 `src/standardize.ts` 已删除），但 BaseExtractor、stage 内其他 legacy DOM 算法与 normalize/pipeline 内的 legacy 算法本体仍未拆解，因此只完成边界子步骤；media family 已通过 canonical adapter 到 Profile/exporter 的专项接线，不再依赖旧 source/poster 兼容语义。normalize-stage 边界迁移动已开始：现役 footnote 标准化算法已从旧 `src/elements/footnotes.ts` 归属原样迁入 `src/stages/normalize/footnotes.ts`（算法与输出逐字不变），stage ports 与 `ExtractionSession` 均改从该 normalize-stage contract 导入 `standardizeFootnotes` / `FOOTNOTE_SECTION_RE`，旧 `src/elements/footnotes.ts` 已删除（无转发壳），专属证据为 `tests/contract/footnote-normalize-stage.test.ts`；现役 heading 标准化模块（`headingRules` / `removePermalinkAnchors` / `isPermalinkAnchor`）也已从旧 `src/elements/headings.ts` 原样迁入 `src/stages/normalize/headings.ts`（行为与导出契约逐字不变），`src/standardize.ts` 与现役测试改从该 normalize-stage contract 导入，旧 `src/elements/headings.ts` 已删除（无转发壳/兼容别名），fail-closed 证据为 `tests/contract/heading-normalize-stage.test.ts`（断言旧路径不存在、生产 `src` 零引用 `elements/headings`，并保留关键 heading serialization/permalink 行为断言）；现役 image 标准化规则（`imageRules`）也已从旧 `src/elements/images.ts` 原样迁入 `src/stages/normalize/images.ts`（行为与导出契约逐字不变，仅调整相对 import），`isBase64Placeholder` 抽出到共享 utility `src/utils/image-placeholders.ts`（removal stage 不再反向依赖 normalize stage），`src/standardize.ts` 与 `src/removals/small-images.ts` 已切换现役引用，旧 `src/elements/images.ts` 已删除（无转发壳/兼容别名），fail-closed 证据为 `tests/contract/image-normalize-stage.test.ts`（断言旧路径不存在、生产 `src` 零引用、无悬挂 alias，并保留关键 imageRules/placeholder 行为断言）；现役 role-based block/list 标准化规则（`div[data-testid^="paragraph"]` / `div[role="paragraph"]` / `div[role="list"]` / `div[role="listitem"]` 及其专属 rule 类型 `StandardizationRule`）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/blocks.ts`（`blockRules`，行为、顺序、DOM 操作与导出逐字不变），`src/standardize.ts` 只从该 normalize-stage contract 导入并 spread 规则，不再定义这些 selector/实现，fail-closed 证据为 `tests/contract/block-normalize-stage.test.ts`（断言旧 standardize.ts 不再包含这些 selector、生产 `src` 中这些 selector 只归属 normalize stage，并覆盖 paragraph/list/ordered-list/nested-list/listitem 真实行为）；heading title normalization（旧 `standardizeHeadings`，含 H1→H2 降级、允许属性复制、删除首个与 metadata.title 相同的 H2，并用现有 `isPermalinkAnchor`/`normalizeText` 语义扣除 permalink anchor 文本）也已原样迁入 `src/stages/normalize/headings.ts`（导出为 `standardizeHeadingTitles`，行为与调用时序逐字不变），`src/standardize.ts` 只从该 normalize-stage contract 导入并调用（`standardizeHeadings` 步骤名与顺序不变），不再本地定义该函数（无兼容别名），fail-closed 证据同为 `tests/contract/heading-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义函数，并覆盖 H1→H2、重复标题删除、permalink anchor 不影响比较、允许属性保留）；现役 divider 清理函数 `removeOrphanedDividers`（移除首尾 `<hr>`、压缩连续 `<hr>`）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（算法、导出与两处 `removeOrphanedDividers[1]/[2]` 调用顺序逐字不变，仅改 import），`src/stages/normalize/footnotes.ts` 改从 cleanup 模块导入，消除 normalize-stage 对 `src/standardize.ts` 的反向依赖，fail-closed 证据为 `tests/contract/cleanup-normalize-stage.test.ts`（断言 standardize.ts 不再定义该函数、normalize-stage 零导入 standardize、cleanup 导出真实函数，并覆盖移除首尾 hr、压缩连续 hr、保留中间有内容的 hr）；现役空白标准化函数 `standardizeSpaces`（递归将文本节点中的 `\xA0` 替换为普通空格，跳过 pre/code/SVG 子树）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/whitespace.ts`（算法、导出与调用时序逐字不变，仅改 import，无兼容别名），fail-closed 证据为 `tests/contract/whitespace-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数、nbsp 替换算法本体仅归属 whitespace 模块、normalize-stage 零导入 standardize，并覆盖 nbsp 替换、pre/code/SVG 跳过与嵌套文本递归）；现役尾部 heading 清理函数 `removeTrailingHeadings`（自底向上移除其后无有意义内容的 trailing headings，含父级内容递归判断）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/headings.ts`（算法、导出与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名），fail-closed 证据为 `tests/contract/trailing-heading-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数与算法本体、normalize-stage 零导入 standardize，并覆盖尾部 heading 删除、遇后续有意义内容停止、嵌套父级内容判断、debug 日志参数与调用步骤；边界迁移，算法本体替换未完成）；空元素清理函数 `removeEmptyElements`（deepest-first 移除空元素，保留 ALLOWED_EMPTY_ELEMENTS、逗号 span div 特例与 NBSP 语义，`br` 视为空 spacer）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeExtractorOutput` 与 `standardizeContent` 两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/remove-empty-elements-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数且无兼容别名、normalize-stage 零导入 standardize，并覆盖空元素删除、ALLOWED_EMPTY_ELEMENTS 保留、逗号 span div、NBSP 保留、br spacer、深度优先、debug 日志与调用时序；br 清理函数 `stripExtraBrElements`（连续 `<br>` 最多保留两个，删除块级兄弟之间的 spacer `<br>` 组与块尾 `<br>`，pre/code 子树在 spacer 扫描中保护，私有 helper `skipWhitespace` 负责空白兄弟扫描）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeExtractorOutput` 与 `standardizeContent` 两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/strip-extra-br-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数且无兼容别名、normalize-stage 零导入 standardize，并覆盖连续 br 上限、块级兄弟/块尾 br 删除、pre/code 保护、空白兄弟扫描、debug 计数日志与两条调用路径时序；边界迁移，算法本体替换未完成）；空行清理函数 `removeEmptyLines`（移除空白/零宽文本节点、折叠换行与多余空格、清理块级元素空白边界、inline 元素空白外移并在 inline 间补空格，跳过 pre/code 子树，私有 helpers `moveWhitespaceOutside`/`isFootnoteRef`/`isTightInline` 一并迁入）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/whitespace.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名），fail-closed 证据为 `tests/contract/remove-empty-lines-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数与 helpers、normalize-stage 零导入 standardize、无兼容别名，并覆盖 pre/code 跳过、空白边界清理、inline 间补空格、punctuation/footnote/tight-inline 规则、debug 日志与调用顺序；边界迁移，算法本体替换未完成）；footnote/heading/heading-title/image/block-list/divider/comment/whitespace/empty-elements/br-cleanup/empty-lines 算法本体替换仍属后续批次；此外自定义元素清理函数 `replaceCustomElements`（逆序处理带连字符的非-inline、非-SVG 元素，创建 div、转移 children 并替换节点）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/custom-elements.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/replace-custom-elements-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数且无兼容别名、normalize-stage 零导入 standardize，并覆盖 div 替换与 children 转移、逆序嵌套处理、inline/SVG/非连字符元素保留、替换 div 不携带旧属性、debug 日志与调用顺序；边界迁移，算法本体替换未完成）；此外 span 转换函数 `convertDataAsSpans`（DATA_AS_ALLOWED 闭集、span[data-as] 转真实元素并 transferContent）与 `convertBlockSpans`（Tailwind/display block span 转 p）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/convert-spans-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该两函数与 DATA_AS_ALLOWED、normalize-stage 零导入 standardize、无兼容别名，并覆盖 allowed/unsupported data-as、大小写不敏感、属性不转移与 children 转移、Tailwind/display block span 转 p、空内容与 inline span 保留、debug 日志与调用顺序；边界迁移，算法本体替换未完成），其本体替换同样属后续批次；此外 layout table 解包函数 `unwrapLayoutTables`（跳过含 thead/tfoot/th/caption 的数据表，仅检查 direct cells，单一非空 cell 且唯一 block child 时以该 child 替换 table）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/tables.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/unwrap-layout-tables-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数、normalize-stage 零导入 standardize、无兼容别名，并覆盖 layout table 解包、数据表保留、多 cell/inline-only/multi-child 保留、nested table 与 direct cell 边界、debug 日志与调用顺序；边界迁移，算法本体替换未完成）；此外 bare span 解包函数 `unwrapBareSpans`（逆序处理无属性 span、转移 children、element.normalize 合并文本）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变——stripUnwantedAttributes 之后、unwrapSpecialLinks 之前，无兼容别名），fail-closed 证据为 `tests/contract/unwrap-bare-spans-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数、normalize-stage 零导入 standardize、无兼容别名，并覆盖 nested bare span、带属性 span 保留、文本合并、debug 日志与调用顺序；边界迁移而非算法替换），其本体替换同样属后续批次；此外 drop cap 合并函数 `standardizeDropCaps`（span[data-caps="initial"] 与相邻 `<small>` 合并文本，否则原地 unwrap span，模块私有 `unwrapInPlace` 等价于 standardize.ts 的 `unwrapElement`，不反向导入 standardize）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法、计数、element.normalize 与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 首步调用显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/standardize-drop-caps-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数、normalize-stage 零导入 standardize、spans 模块使用私有 unwrap helper、无兼容别名，并覆盖 small 合并、原地 unwrap、嵌套内容、其他属性 span 保留、debug 日志与调用顺序；边界迁移而非算法替换）；此外属性剥离函数 `stripUnwantedAttributes`（含其唯一 helper `filterExtractorClasses`：遍历 root 与全部 descendants，SVG 保留渲染属性但正常模式移除 class，footnote ids、code language class、`footnote-backref`、callout classes 与 extractor `data-defuddle` 保留，extractorOutput 非-debug 只保留 extractor class tokens，debug 使用 `ALLOWED_ATTRIBUTES_DEBUG`/`data-*`，normal 使用 `ALLOWED_ATTRIBUTES`，计数与日志保持）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/attributes.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeExtractorOutput` 与 `standardizeContent` 两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/strip-unwanted-attributes-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数与 helper、normalize-stage 零导入 standardize、无兼容别名，并覆盖 normal/debug 白名单模式、SVG 属性保留与 class 移除、extractor classes/data-defuddle、root+descendants 遍历、debug 计数日志与调用顺序；边界迁移而非算法替换，算法本体替换未完成）；此外 SVG 颜色解析函数 `resolveSvgColors`（含其 SVG fallback 专属 helpers `hasStyleProp`/`applySvgFallbackStyles`/`resolveTailwindClasses`：浏览器环境经 getComputedStyle 解析 CSS 变量，非浏览器环境按变量名/Tailwind palette 语义推断，丢失 CSS 的 class 化 SVG 应用 fallback fill/stroke）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/svg.ts`（算法、`Document` 参数与调用时序逐字不变，该流程原本就不读 module-level `_debug`、迁移后亦无模块级 debug 状态，`standardizeContent` 调用步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/resolve-svg-colors-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数、helpers 私有归属 svg 模块且不导出、normalize-stage 零导入 standardize、无兼容别名、svg 模块无模块级 debug 状态，并覆盖 CSS 变量经 Tailwind palette 解析、未样式化 shape 的 fallback fill/stroke/stroke-opacity、Tailwind class 转 rgba 属性与调用顺序；边界迁移而非算法替换）。此外元素标准化主函数 `standardizeElements`（含其私有规则组合 `ELEMENT_STANDARDIZATION_RULES`：`headingRules`/`imageRules`/`blockRules` 的 spread；规则迭代 transform 替换、`code > pre` 嵌套修复、LaTeXML equation table marker collapse（marker 标记 `data-defuddle-math-display="block"`）、`ltx_note_outer` 移除与 `ltx_ref` 解包、空表移除、单列 layout table 解包、video `controls` 补齐、`lite-youtube` → embed iframe 转换、processedCount 日志与 `se:` sub-profile 计时）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/elements.ts`（算法、DOM 操作、规则顺序、步骤名与输出逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 调用显式传 debug 且步骤名与顺序不变——standardizeHeadings 之后、resolveSvgColors 之前，无兼容别名，normalize-stage 零导入 standardize），fail-closed 证据为 `tests/contract/standardize-elements-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数与规则组合、无兼容别名、normalize-stage 零导入 standardize、debug 显式参数、调用步骤名与顺序，并覆盖 equation marker collapse、空表移除、video controls、lite-youtube 转换、layout table 边界、code>pre 修复与规则接线；边界迁移，算法本体替换未完成）。此外 wrapper 展平函数 `flattenWrapperElements`（含其私有 helpers `hasDirectInlineContent`/`shouldPreserveElement`/`isWrapperElement`/`processElement`/`processTopLevelElements`/`processRemainingElements`/`finalCleanup`：三段式固定点循环——顶层处理、最深优先的剩余 wrapper 处理与 finalCleanup 兜底展开；保留 SVG、PRESERVE_ELEMENTS、callout、语义 role 与语义 class 不展开，纯 inline/文本内容转 `<p>`，`data-defuddle-math*` 标记随转保留，Date.now 计时语义不变）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/flatten.ts`（算法、DOM 操作、递归/处理顺序、Date.now 计时语义与 `flattenWrapperElements[1]/[2]` 两个调用步骤名及顺序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名，normalize-stage 零导入 standardize），fail-closed 证据为 `tests/contract/flatten-wrappers-normalize-stage.test.ts`（断言函数与私有 helpers 归属 flatten 模块、无兼容别名、normalize-stage 零反向导入、依赖只向内指向 constants/utils、两个调用步骤保持顺序与同一函数、debug 显式参数，并覆盖 block wrapper 展开、inline/文本转 p、protected tags/roles/classes 不展开、嵌套 wrapper、空元素与 no-op；边界迁移而非算法替换，算法本体替换未完成）。此外特殊链接处理函数 `unwrapSpecialLinks`（含其私有 helper `unwrapElement`：`code a` 链接解包、`javascript:` 链接解包、包裹 heading 的 block 级链接重构为 heading 内部链接、`href="#…"` 包裹 heading 的链接解包；`doc` 显式传入而非依赖 standardizer 隐式状态）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/links.ts`（算法、DOM 操作、处理顺序与 link-restructure 语义逐字不变，`standardizeContent` 非-debug 分支显式传 `doc` 且步骤名与顺序不变——unwrapBareSpans 之后、removeObsoleteElements 之前，无兼容别名，normalize-stage 零导入 standardize），fail-closed 证据为 `tests/contract/unwrap-special-links-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数与 helper、helper 保持私有未导出、无兼容别名、normalize-stage 零导入 standardize、links 模块依赖向内、调用步骤名与位置保持，并覆盖 code 内链接解包、javascript: 链接解包、heading 重构、anchor-heading 解包、非 direct-child heading 与空 href 不动的边界；边界迁移，算法本体替换未完成）。svg-color/element-standardization/wrapper-flatten/special-links-unwrap 算法本体替换仍属后续批次，Story C 仍为 `in-progress`。此外，registry structural boundary 增量（Story B/D，本轮）已把 source 层 extractor 结构契约收口到 `src/sources/contracts.ts`（`SourceExtractor`/`SourceExtractorConstructor`），registry 与 runner 的类型面不再引用 `BaseExtractor`；这不改变五阶段内部其余 legacy DOM 算法的迁移状态。Story C/D 增量：legacy standardize 编排壳已删除——`src/standardize.ts` 的两个编排函数 `standardizeContent`/`standardizeExtractorOutput` 已逐字迁入 `src/stages/normalize/pipeline.ts` 并更名为 `normalizeContent`/`normalizeExtractorOutput`（步骤、顺序、debug/profile 语义与输出不变，无兼容别名，normalize 模块只向内依赖、不导入 standardize），`ExtractionSession` 与 stage ports 改从 normalize/pipeline 接线，`StageHost` 能力与 profile step 名改为 `normalizeContent`，旧文件已删除且生产 `src` 零反向引用（fail-closed 证据 `tests/contract/stage-host-normalize-pipeline-boundary.test.ts`，锁定旧文件不存在、pipeline 归属与向内依赖、零生产反向引用、步骤顺序与 extractor cleanup 行为）。normalize/pipeline 成为唯一 normalize 编排边界，但其算法本体仍是后续替换项。RFC-6201 增量：`standardize` 兼容门禁已删除——`CanonicalStageOptions` 闭集不再声明 `standardize`，stage ports 的全部 `input.options.standardize` 条件分支（adoptExternalFootnotes、recoverFootnotes、standardizeFootnotes、recoverCallouts、recoverMath、recoverCode、recoverMedia、normalizeContent）已移除，canonical recover/normalize 路径固定执行、步骤名与顺序不变，无兼容 alias，fail-closed 证据 `tests/contract/standardize-option-retirement.test.ts`（锁定公共与 canonical 选项闭集不含该字段、生产 `src` 零读、默认值不再播种，并以空选项运行验证 footnote 标准化仍执行）。RFC-6201 增量批次：`code > pre` 嵌套修复已从 `src/stages/normalize/elements.ts` 迁入 recover-stage 专属 `src/stages/recover/code.ts`（`recoverCodeFamily` 候选扫描前逐字迁移原 normalize 分支，解包外层 `<code>`，行为与幂等性不变，无兼容别名），normalize 旧分支已删除，fail-closed 证据 `tests/contract/code-family-switch.test.ts`（解包+canonical 重建、幂等、exporter fence、normalize 源零 selector）与 `tests/contract/standardize-elements-normalize-stage.test.ts`（normalize 不再重写该嵌套）；RFC-6201 增量批次：LaTeXML equation-table collapse（`table.ltx_equation` / `table.ltx_eqn_table` / `table.ltx_equationgroup`，仅当含 `[data-defuddle-math="recovered"]` marker 时 collapse：marker 标记 `data-defuddle-math-display="block"` 并以 fragment 替换 table；无 marker 时保留 table）已从 `src/stages/normalize/elements.ts` 迁入 recover-stage 专属 `src/stages/recover/math.ts`（`recoverMathFamily` 在 `math.recover` handler 候选扫描后执行 collapse，识别、幂等与 processedCount 统计语义不变，无兼容别名），normalize 中旧分支已删除，fail-closed 证据为 `tests/contract/math-family-switch.test.ts`（覆盖 marker collapse、无 marker 保留、嵌套 ltx_equationgroup collapse、幂等与 equation-table fixture 回归）与 `tests/contract/standardize-elements-normalize-stage.test.ts`（锁定 normalize/elements.ts 零 ltx_equationgroup、equation-table selector 归属 recover/math）；RFC-6201 增量批次：arXiv LaTeXML footnote-mark 清理（`span.ltx_note_outer` 移除与 `a.ltx_ref` 解包——仅当链接内含 `span.ltx_ref_tag` / `span.ltx_text.ltx_ref_tag` 时以完整 textContent 替换链接，其他 `ltx_ref` 保留）已从 `src/stages/normalize/elements.ts` 迁入 recover-stage 专属 footnote-family pass（`src/stages/recover/footnotes.ts` 的 `recoverFootnoteFamily` 私有 helper `recoverLatexmlFootnoteMarks`，行为、幂等性与 processedCount 统计语义不变，无兼容别名），normalize 中旧分支已删除，fail-closed 证据为 `tests/contract/footnote-family-latexml-switch.test.ts`（覆盖 note_outer 移除、ref-tag 解包、无 ref-tag 链接保留、幂等、arXiv fixture 回归与 normalize 源码零 ltx selector）与 `tests/contract/standardize-elements-normalize-stage.test.ts`（锁定 normalize 不再触碰该清理）；RFC-6201 增量批次：媒体 legacy 分支（`video:not([controls])` 补齐 `controls` 与 `lite-youtube` → 等价 embed iframe 转换——videoid 缺失时保留原节点，有 videoid 时 width=560/height=315/src=`https://www.youtube.com/embed/{videoId}`/title 取 `videotitle` 或默认 `YouTube video player`/frameBorder=0/标准 `allow` 列表/`allowfullscreen`）已从 `src/stages/normalize/elements.ts` 迁入 media-family 专属 pass（`src/stages/recover/media.ts` 的 `recoverMediaFamily` 私有 helper `recoverLegacyMediaElements`，在 `media.recover` handler 候选扫描后执行，与历史时序一致；属性/默认值、幂等性与 processedCount 统计语义不变，无兼容别名，既有 media recover handler 行为不变），normalize 中旧分支已删除，fail-closed 证据为 `tests/contract/media-family-legacy-elements-switch.test.ts`（覆盖 video controls、iframe 全属性、无 videoid 保留、幂等、源码归属与 handler 行为不变）与 `tests/contract/standardize-elements-normalize-stage.test.ts`（锁定 normalize 不再触碰 video/lite-youtube）；`standardizeElements` 其余分支（空表/layout 表）与 normalize/pipeline 算法本体仍属后续批次，BaseExtractor 与整个 legacy orchestrator 迁移状态不变。RFC-6201 增量批次（table 算法归属收口）：`standardizeElements` 尾部的两个 table 专属 legacy 分支——空表移除（所有 td/th 无有效文本且无 img/picture/video/audio/iframe/svg/math 时整表删除）与基于 `isDirectTableChild` 的单列 layout-table 解包（跳过含 direct `th` 的数据表，direct rows 每行至多一个 direct cell 时以 fragment 替换 table）——已从 `src/stages/normalize/elements.ts` 迁入 table 边界 `src/stages/normalize/tables.ts`（新增导出 `standardizeTables`，私有 helpers `removeEmptyTables`/`unwrapSingleColumnTables`，算法、DOM 操作、先移除后解包的顺序、幂等性与 combined processedCount/debug 语义（`Converted embedded elements:`）逐字保留），`normalizeContent` 在与旧 `standardizeElements` 体内相同的相对时点接线（新步骤 `standardizeTables`：standardizeElements 之后、resolveSvgColors 之前），其后既有的 `unwrapLayoutTables` 步骤保持不变、两者算法不同且各执行一次（无重复工作）；`src/stages/normalize/elements.ts` 不再包含任何 table selector/算法与 `isDirectTableChild` 依赖，无兼容别名，fail-closed 证据为 `tests/contract/standardize-tables-normalize-stage.test.ts`（源码归属、pipeline 时序与单次调用、空表删除与媒体表保留、单列表解包与 th 数据表保护、嵌套表 direct-child 边界、幂等、debug/processedCount 语义与 normalizeContent 端到端顺序）以及更新后的 `tests/contract/standardize-elements-normalize-stage.test.ts`（锁定 elements.ts 零 table 算法、空表/单列表不再被其触碰）与 `tests/contract/unwrap-layout-tables-normalize-stage.test.ts`（import 形状更新，行为断言不变）。

### Story D：删除 legacy runtime、门禁和迁移材料（`in-progress`）

- 删除旧 response、runtime adapter、兼容 gate、migration harness、rollback material。
- 用新 contract/golden/security/release 测试替代旧兼容基线。
- 完成文档和静态可达性审计。

分批删除顺序与剩余边界（详见 Story pack）：

1. `ExtractionSession` 退役 legacy projection、`runAttempt()` facade 与 async compatibility wrapper，只保留基础设施职责（已完成；`src/application/canonical-projection.ts` 已删除，专属证据见 `tests/contract/rfc-6201-canonical-attempt-fallbacks.test.ts`、`tests/contract/rfc-6201-stage-input.test.ts`）。
2. `website/src/convert.ts`、`website/src/client/parser.ts`、`website/src/client/playground.ts` 与 website docs 已改走公共 `read`/`exportDocument` canonical 边界，worker/playground 不再合成或消费 legacy 响应字段（已完成，专属证据见 `website/tests/convert-canonical.test.ts`、`website/tests/parser-canonical.test.ts`）。
3. 删除 `src/defuddle.ts` legacy facade 本体及其在 `src/node.ts` 等处的导出残留（已完成；两个历史测试 helper 本体也已删除，package exports 契约测试新增静态断言锁定生产零可达）。
4. 分批迁移/删除 legacy tests 与 fixtures（剩余根目录/integration/unit legacy fixture），改用 canonical/golden 等价门禁；extractor options、平台 adapter、fixture/intermediate golden、性能/schema fallback 和 `tests/integration/extractor-stage-contracts.test.ts` 已完成迁移。
5. 删除旧 compatibility harness、legacy Markdown compatibility gate、dual-run diff、rollback flag 与旧 release compatibility report（已完成；正常候选版本 release rollback drill 保留，专属证据为 `tests/contract/rfc-6201-legacy-compat-material.test.ts`、`scripts/release/clean-install-smoke.mjs` 与 release checks）。
6. 删除死的 legacy math facade `src/elements/math.ts` / `math.core.ts` / `math.full.ts`（已完成；零消费者验证后整体移除，无转发壳，vitest 旧 alias 同步移除，fail-closed 证据 `tests/contract/legacy-math-facade-retirement.test.ts`）。后续收口：`src/elements/math.base.ts` 也已删除（`in-progress` 状态不变）——`wrapRawLatexDelimiters` 及其私有依赖逐字迁入 `src/stages/recover/raw-latex.ts`，`LOOKS_LIKE_LATEX_RE` 收回为 `src/removals/small-images.ts` 本地常量，其余导出零消费者随删，fail-closed 证据同步更新，现役 `src/handlers/math/` 独立实现不变。
7. 删除 `standardize` 兼容门禁（已完成）：公共 `DefuddleOptions`、`CanonicalStageOptions` 与 `DEFAULT_PARSE_OPTIONS` 不再声明/播种 `standardize`，stage ports 全部 `input.options.standardize` 条件分支移除，canonical recover/normalize 固定执行，无兼容 alias；fail-closed 证据 `tests/contract/standardize-option-retirement.test.ts`。
8. registry structural boundary 增量（本轮，`in-progress` 不变）：`src/extractor-registry.ts` 已脱离 `BaseExtractor`/`ExtractorOptions`，改用 `src/sources/contracts.ts` 的 `SourceExtractor`/`SourceExtractorConstructor` 结构契约（行为、注册顺序、错误语义与构造参数完全不变）；`src/extractors/_base.ts` 的 `ExtractorOptions` 改为 source 契约的类型引用；fail-closed 证据 `tests/contract/rfc-6201-registry-structural-contract.test.ts`。剩余：`BaseExtractor` 本体与全部 concrete extractor 的结构/算法迁移仍属后续批次，本项不得据此标记完成。
9. media legacy 分支删除增量（本轮，`in-progress` 不变）：`src/stages/normalize/elements.ts` 的两个媒体 legacy 分支（`video:not([controls])` 补齐 `controls` 与 `lite-youtube` → embed iframe 转换）已删除并逐字迁入 media-family 专属 pass（`src/stages/recover/media.ts` 的 `recoverLegacyMediaElements`，行为、属性/默认值、幂等性与 processedCount 语义不变，无兼容别名/转发壳，既有 media recover handler 行为不变），fail-closed 证据 `tests/contract/media-family-legacy-elements-switch.test.ts` 与 `tests/contract/standardize-elements-normalize-stage.test.ts`。
10. conversation family source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/_conversation.ts` 改为 source 自有的抽象对话 extractor，直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约（仅持有 conversation family 实际需要的 document/url/schemaOrgData/`SourceExtractorOptions` 与 `extractorOptions`/`schemaData` getter，及默认 `canExtractAsync`/`prefersAsync`/`extractAsync` 行为），不再继承或导入 `BaseExtractor`，也不是通用 base 克隆或兼容 adapter；chatgpt/claude/gemini/grok 构造参数类型改用 source 契约的 `SourceExtractorOptions`，registry 行为与结构可赋值性不变，extract/createContentHtml 与 direct-output 行为保持；fail-closed 证据 `tests/contract/conversation-source-contract.test.ts`。剩余：其余 concrete extractor 仍留在 `BaseExtractor`（`src/extractors/_base.ts` 本体本批不删），属后续批次，本项不得据此标记完成。

11. 简单 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/leetcode.ts`、`src/extractors/wikipedia.ts`、`src/extractors/bbcode-data.ts` 三个简单 concrete extractor 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅持有各自实际需要的 document 上下文字段，并各自内联默认 `canExtractAsync=false`/`prefersAsync=false`/`extractAsync` 委托 `extract` 的行为；无通用 base 克隆或兼容 adapter，canExtract/extract 的 selector 输出与 BBCode 解析行为逐字不变，registry 注册顺序与 fallback 行为不变；fail-closed 证据 `tests/contract/rfc-6201-simple-extractors-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性与默认 async 探针、代表性输出行为）。剩余：其余 concrete extractor 与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

12. 同步 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/discourse.ts`、`src/extractors/github.ts`、`src/extractors/lwn.ts` 三个同步 concrete extractor 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅保留各自实际需要的上下文（discourse：document/url/options；github：document/url/schemaOrgData/options，并保留 `tests/extractor-options.test.ts` 验收所需的 `extractorOptions`/`schemaData` getter；lwn：document/options），并各自内联默认 `canExtractAsync=false`/`prefersAsync=false`/`extractAsync` 委托 `extract` 的行为；无通用 base 克隆或兼容 adapter，canExtract/extract 行为、selector/HTML 清洗、comments 构建、URL/date 处理逐字不变，registry 注册顺序与 fallback 行为不变；`tests/extractor-options.test.ts` 仅将 github 所在数组的返回类型注解改为结构视图（运行时断言不变）。fail-closed 证据 `tests/contract/rfc-6201-sync-extractors-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性与默认 async 探针、discourse/github/lwn 各自代表性输出与 includeReplies=false 行为）。剩余：其余 concrete extractor 与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

13. 无网络同步 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/medium.ts`、`src/extractors/gmail.ts`、`src/extractors/hackernews.ts` 三个无网络同步 concrete extractor 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅保留各自实际需要的上下文（medium：document/schemaOrgData；gmail：document/options；hackernews：document/url/options，并保留 `tests/extractor-options.test.ts` 既有验收所需的 `extractorOptions`/`schemaData` getter，该测试本轮无需改动），并各自内联默认 `canExtractAsync=false`/`prefersAsync=false`/`extractAsync` 委托 `extract` 的行为；无通用 base 克隆或兼容 adapter，canExtract/extract 行为、selector、DOM 清洗、includeReplies、URL/title/date 处理逐字不变，registry 注册顺序与 fallback 行为不变。fail-closed 证据 `tests/contract/rfc-6201-no-network-extractors-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性与默认 async 探针、medium/gmail/hackernews 各自代表性输出与 includeReplies=false 行为）。剩余：其余 concrete extractor 与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

14. 同步社交 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/linkedin.ts`、`src/extractors/bluesky.ts`、`src/extractors/threads.ts` 三个同步社交 concrete extractor 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅保留各自实际需要的 document/options 上下文，postTitle 以模块内小型本地函数实现（非 base 克隆），并各自内联默认 `canExtractAsync=false`/`prefersAsync=false`/`extractAsync` 委托 `extract` 的行为；无通用 base 克隆或兼容 adapter，canExtract/extract 行为、selector、DOM 清洗、includeReplies、URL/date/metadata 处理逐字不变，registry 注册顺序与 fallback 行为不变，既有测试无需改动。fail-closed 证据 `tests/contract/rfc-6201-social-sync-extractors-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性与默认 async 探针、linkedin/bluesky/threads 各自代表性输出与 includeReplies=false 行为）。剩余：其余 concrete extractor 与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

15. 同步 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/mastodon.ts`、`src/extractors/nytimes.ts` 两个同步 concrete extractor 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅保留各自实际需要的上下文（mastodon：document/url/options，postTitle 为模块内小型本地函数而非 base 克隆；nytimes：仅 document，schemaOrgData/options/url 参数仍接受但不存储，现有行为无任何读取），并各自内联默认 `canExtractAsync=false`/`prefersAsync=false`/`extractAsync` 委托 `extract` 的行为；无通用 base 克隆或兼容 adapter，canExtract/extract 行为、selector、DOM 注入/清洗、includeReplies、URL/date/metadata 处理逐字不变，registry 注册顺序与 fallback 行为不变，既有测试无需改动。fail-closed 证据 `tests/contract/rfc-6201-mastodon-nytimes-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性与默认 async 探针（含空文档时 fail-closed 抛错通过 async 委托透传）、mastodon 的 includeReplies/URL 行为与 nytimes 的 preload JSON 渲染/contentSelector 行为）。剩余：其余 concrete extractor（reddit/substack/twitter/x-article/x-oembed/youtube/bilibili/c2-wiki/medium 等仍留在 `BaseExtractor` 的批次）与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

16. 同步 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/substack.ts`、`src/extractors/x-article.ts` 两个同步无 fetch 的 concrete extractor 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅保留各自实际需要的上下文（substack：仅 document，url/schemaOrgData/options 参数仍接受但不存储；x-article：document/url，schemaOrgData/options 同样接受但不存储），并各自内联默认 `canExtractAsync=false`/`prefersAsync=false`/`extractAsync` 委托 `extract` 的行为；无通用 base 克隆或兼容 adapter，canExtract/extract 行为、preload JSON 注入与二次注入幂等、contentSelector、DOM 清洗、URL/metadata 处理逐字不变，registry 注册顺序与 fallback 行为不变；既有 `tests/extractor-options.test.ts` 仅将 x-article 移出四参转发断言数组（该 extractor 现不读取 options/schema.org 数据，无转发可验收，运行时断言不变）。fail-closed 证据 `tests/contract/rfc-6201-substack-x-article-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性与默认 async 探针、substack preload 注入/note permalink 代表性输出、x-article 标题/作者/embedded tweet/code block 代表性输出）。剩余：其余 concrete extractor（reddit/twitter/x-oembed/youtube/bilibili/c2-wiki 等仍留在 `BaseExtractor` 的批次）与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

17. 同步 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/twitter.ts` 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅保留实际需要的上下文（document/url/schemaOrgData/options，并保留 `tests/extractor-options.test.ts` 既有验收所需的 `extractorOptions`/`schemaData` getter，该测试本轮无需改动），postTitle 以模块内小型本地函数实现（非 base 克隆），内联默认 `canExtractAsync=false`/`prefersAsync=false`/`extractAsync` 委托 `extract` 的行为；无兼容 adapter，canExtract/extract 行为、conversation cell 扫描与 "Discover more" 边界、thread/reply 分类、emoji/quoted post/图片/card 处理、includeReplies、tweetId/tweetAuthor/metadata 逐字不变，registry 注册顺序与 fallback 行为不变。fail-closed 证据 `tests/contract/rfc-6201-twitter-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性与默认 async 探针（含空文档 fail-closed 抛错透传）、thread/reply/quoted post/图片 large 变体/includeReplies=false/边界截断代表性输出）。剩余：其余 concrete extractor（reddit/x-oembed/youtube/bilibili/c2-wiki 等仍留在 `BaseExtractor` 的批次）与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

18. 网络优先 concrete extractor source 迁移增量（本轮，`in-progress` 不变）：`src/extractors/reddit.ts`、`src/extractors/x-oembed.ts` 两个网络优先的 concrete extractor 已直接实现 `src/sources/contracts.ts` 的闭合 `SourceExtractor` 结构契约：不再 import 或继承 `BaseExtractor`，也不引用旧 `ExtractorOptions` 别名，构造参数保持历史形状（document, url, schemaOrgData?, `SourceExtractorOptions?`），仅保留各自实际需要的上下文（reddit：document/url/schemaOrgData/options，并保留 `extractorOptions`/`schemaData` getter 以满足 `tests/extractor-options.test.ts` 既有四参转发验收；x-oembed：document/url/schemaOrgData/options，postTitle 与 fetch 解析为模块内小型本地成员，非 base 克隆），无兼容 adapter；canExtract/canExtractAsync/prefersAsync、old.reddit 与 Atom feed 路径、请求缓存与登录墙判定、FxTwitter/oEmbed 回退、article/tweet 渲染、includeReplies、URL/date/metadata 行为逐字不变，registry 注册顺序与 fallback 行为不变，既有测试无需改动（后续勘误同审计快照：该批次契约测试中对 old-Reddit 文档直接调用 `extractAsync` 期待 reject 的断言已改为离线 fetch 端口下的 fail-closed 拒绝与 sync/async 等价断言，不触真实网络）。fail-closed 证据 `tests/contract/rfc-6201-reddit-x-oembed-source-contract.test.ts`（零 `_base`/`BaseExtractor`/`ExtractorOptions` 依赖、结构 SourceExtractor 可赋值性、空文档 fail-closed 探针与无网络 async 拒绝、注入 fetch 端口下的 reddit old.reddit 优先路径与 x-oembed FxTwitter→oEmbed 回退代表性输出、includeReplies=false 门控）。剩余：其余 concrete extractor（youtube/bilibili/c2-wiki 等仍留在 `BaseExtractor` 的批次）与 `src/extractors/_base.ts` 本体仍 in-progress，属后续批次，本项不得据此标记完成。

## 5. 完成判定

只有同时满足以下条件，本 RFC 才能标记 `implemented`：

1. 生产 `read` 路径不再构造或消费 `DefuddleResponse`。
2. 五阶段使用 canonical IR/Profile contract，而不是 legacy stage wrapper。
3. exporter 只消费 validated Profile。
4. 旧入口、旧输出、旧 extractor/runtime adapter、旧版本 gate、migration harness 和 rollback material 均不可达并已删除。
5. 新 golden、contract、security、CLI/Worker integration、package/release smoke 全部通过。
6. README、CLAUDE、PRD、RFC、Story 和状态审计只保留一个现役答案。

## 6. 回滚边界

不提供运行时回滚到旧 Defuddle。迁移失败时停止当前发布并修复新 contract；Git 历史只用于开发诊断，不恢复长期双轨。
