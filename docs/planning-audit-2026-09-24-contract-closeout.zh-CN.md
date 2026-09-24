# 硬分叉契约收口与文档状态审计（2026-09-24）

> 这是当前规划状态的唯一现役快照。2026-09-23 的审计和架构收尾文件保留为历史记录，不再作为当前状态来源。

## 结论

公共 package surface 已完成硬分叉切换：当前 exports 为 `.`、`./browser`、`./node`、`./hardfork`，公共入口为 `read` 与 `exportDocument`。内部生产管线仍有 source/runtime registry、部分 legacy DOM 算法和测试 fixture 迁移未收口，因此 P6.1 和 RFC-6101 不能继续标记为整体 `implemented`。

下一阶段由 [RFC-6201](rfc/rfc-6201-engine-contract-closeout.zh-CN.md) 负责收口。它不恢复旧兼容目标，而是把剩余工作重新定义为四个新 contract 和一条内部迁移路径。Story A 已验收；Story B/C 的 canonical 子步骤持续推进：五阶段输入已迁移到 canonical stage metadata、canonical attempt 的空文档与异常分支直接构造 `CanonicalStageExport`、ConversationExtractor、公共 `read`、CLI 与 website worker/playground 生产路径均已脱离 `src/defuddle.ts` facade 与 `DefuddleResponse`。Story D 第 1、2、3、5 批已完成：ExtractionSession 的 session-level legacy projection、`runAttempt()` facade、async compatibility wrapper、application projection 与历史测试 helper 已删除，website worker/playground 已迁移，`src/defuddle.ts` 已从生产删除，旧 compatibility/migration/legacy-new rollback 材料已退役；第 4 批本轮又完成了 canonical media Profile、五种 exporter 的 media degradation、website 搜索/playground 漂移修正、release drill 证据重建及 extractor registry provider 隔离，footnote 标准化已迁入 normalize-stage contract、旧 callout 算法本体 `src/elements/callouts.ts`（`standardizeCallouts`）已在零消费验证后删除（callout recover 由现役 `src/stages/recover/callouts.ts` + `src/handlers/callouts/` 承担，fail-closed 证据 `tests/contract/legacy-callout-retirement.test.ts`），死的 legacy math facade（`src/elements/math.ts` / `math.core.ts` / `math.full.ts`）也已删除（零生产消费者、不在 package exports；`src/elements/math.base.ts` 亦已删除——`wrapRawLatexDelimiters` 逐字迁入 `src/stages/recover/raw-latex.ts`、`LOOKS_LIKE_LATEX_RE` 收回 `src/removals/small-images.ts` 本地常量，vitest 旧 `./elements/math` alias 已移除，fail-closed 证据 `tests/contract/legacy-math-facade-retirement.test.ts`），heading 标准化模块（`headingRules` / `removePermalinkAnchors` / `isPermalinkAnchor`）也已从旧 `src/elements/headings.ts` 原样迁入 `src/stages/normalize/headings.ts`，旧模块已删，fail-closed 证据 `tests/contract/heading-normalize-stage.test.ts`，image 标准化规则（`imageRules`）也已从旧 `src/elements/images.ts` 原样迁入 `src/stages/normalize/images.ts`（`isBase64Placeholder` 抽出到共享 utility `src/utils/image-placeholders.ts`，removal stage 不再反向依赖 normalize stage），旧模块已删，fail-closed 证据 `tests/contract/image-normalize-stage.test.ts`；role-based block/list 标准化规则（`div[data-testid^="paragraph"]` / `div[role="paragraph"]` / `div[role="list"]` / `div[role="listitem"]` 及其专属 `StandardizationRule` 类型）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/blocks.ts`（输出、顺序与 DOM 操作逐字不变，standardize.ts 仅 spread 导入），fail-closed 证据 `tests/contract/block-normalize-stage.test.ts`；heading title normalization（旧 `standardizeHeadings`）亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/headings.ts` 为 `standardizeHeadingTitles`（行为与调用时序不变，无兼容别名，`tests/contract/heading-normalize-stage.test.ts` 锁定，算法本体替换未完成），divider 清理函数 `removeOrphanedDividers` 亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（`src/stages/normalize/footnotes.ts` 改从 cleanup 导入，消除 normalize-stage 对 standardize.ts 的反向依赖，`tests/contract/cleanup-normalize-stage.test.ts` 锁定，算法本体替换未完成），注释清理函数 `removeHtmlComments` 亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（算法与调用时序逐字不变，仅 debug 参数显式传入，无兼容别名），fail-closed 证据同为 `tests/contract/cleanup-normalize-stage.test.ts`；空白标准化函数 `standardizeSpaces`（递归替换文本节点 `\xA0` 为普通空格，跳过 pre/code/SVG 子树）亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/whitespace.ts`（算法、导出与调用时序逐字不变，仅改 import，无兼容别名），fail-closed 证据为 `tests/contract/whitespace-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数、nbsp 替换算法本体仅归属 whitespace 模块、normalize-stage 零导入 standardize，并覆盖 nbsp 替换、pre/code/SVG 跳过与嵌套文本递归；边界迁移，算法本体替换未完成），尾部 heading 清理函数 `removeTrailingHeadings`（自底向上移除其后无有意义内容的 trailing headings，含父级内容递归判断）亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/headings.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名），fail-closed 证据为 `tests/contract/trailing-heading-normalize-stage.test.ts`（覆盖尾部 heading 删除、遇后续有意义内容停止、嵌套父级内容判断、debug 日志参数与调用步骤；边界迁移，算法本体替换未完成），剩余是 BaseExtractor runtime、五阶段内部其他 legacy DOM 算法、standardize 其余实现，以及尚未迁移的 legacy tests/fixtures。

## 现役状态矩阵

| 事实面 | 状态 | 结论 |
| --- | --- | --- |
| 公共 API | `changed-and-verified` | `read` / `exportDocument` 已是现役入口；旧 `compat` / `full` 不在 exports map |
| Profile / exporter | `changed-and-verified` | RFC-6201 Story A 的闭集契约、fail-closed 输入和 golden 已验收；media（video/source/poster）语义已完成 Profile、validator、adapter、exporter capability 和独立契约回归；subscript/superscript 的代码路径已补齐，但其 fixture/golden、行为矩阵和 capability report 尚未验收，旧 fixture/golden 仍不作为基线 |
| Source contract | `in-progress` | hard-fork `read` 与公共 `read` 均已把 `SourceDocument` 的 owned document 交给 application extraction；source stage adapter、`SourceExtractorOutput`/`SourceExtractorOptions` 已在 `src/sources` 冻结；`src/sources/extractor-runtime.ts` 已通过 `extractor-registry-provider.ts` 隔离 concrete registry 依赖，并由 contract test 锁定转发语义；ConversationExtractor 的临时文档也已直接走 canonical `ExtractionSession.runAttemptCanonical()`。session 内部仍依赖 BaseExtractor runtime 与 DOM helper |
| Orchestrator | `in-progress` | export port 已输出 `CanonicalStageExport`，五阶段输入已迁移到 DOM-free `CanonicalStageInputMetadata + CanonicalStageOptions`（`src/stages/canonical-input.ts`）；但 find/recover/filter/normalize 仍包装 legacy DOM 算法，属于 Story B/C 的未收口内部迁移 |
| Legacy retirement | `in-progress` | 生产 `src/public/read.ts`、`src/cli.ts`、ConversationExtractor、`website/src/convert.ts` 与 website client 已不 import `src/defuddle.ts` 或 `DefuddleResponse`；第 5 批已删除旧 compatibility/migration/legacy-new rollback 材料并保留正常 release rollback，application projection 与历史 helper 本体也已删除，旧 callout 算法本体 `src/elements/callouts.ts` 已删除且生产零引用，当前仍剩 BaseExtractor runtime、stage/standardize 其余 legacy 实现及未迁移 tests/fixtures |
| 文档 | `changed-and-verified` | 活跃索引、README、CLAUDE 和状态快照已按本文件对齐 |
| 规则 | `verified-current` | 工程硬约束仍以 `docs/engineering-constraints.zh-CN.md` 为准 |
| 记忆 | `not-applicable` | 没有获准写入的长期 Agent memory |

## 文档状态

### PRD

- `in-progress`：P6.1（公共边界切换已完成，等待 RFC-6201 收口内部运行时）。
- `deferred`：P4.3、P4.4、P5.2、P5.3。它们保留已实现代码和测试证据，但旧依赖链分别指向 deferred/superseded 的 handler、兼容 exporter 或产品化边界；在 RFC-6201 完成前不接受父级状态，后续按新 Source/Profile/Exporter contract 重新验收。
- `deferred`：P2.1、P2.1 input notes、P2.2、P2.3、P3.1、P3.2、P3.3、P4.1、P4.2。
- `superseded`：P2.4、P5.1。

### RFC

- `implemented`：RFC-5304。
- `in-progress`：RFC-6101、RFC-6201。
- `deferred`：RFC-4301 至 RFC-4303、RFC-4402 至 RFC-4405、RFC-5101、RFC-5201 至 RFC-5204、RFC-5301 至 RFC-5302。代码或局部 Story 已存在，但旧验收边界依赖已延期/废弃目标；不得把局部实现当作当前 RFC 完成。
- `deferred`：RFC-2101 至 RFC-2103、RFC-2201 至 RFC-2203、RFC-2301 至 RFC-2302、RFC-3101 至 RFC-3103、RFC-3201 至 RFC-3203、RFC-3301 至 RFC-3303、RFC-4101 至 RFC-4103、RFC-4201 至 RFC-4203（与 P2.1-P2.3、P3.1-P3.3、P4.1、P4.2 的 deferred 状态一致）。
- `superseded`：RFC-2401、RFC-4401、RFC-4406、RFC-5102、RFC-5103、RFC-5303。

其中 `in-progress` 不是“完全没有代码”，而是缺少新 contract 的生产接线、专属验收或父级收口。`deferred` 表示局部代码存在但整条依赖链尚未按新契约重基线。历史实现记录不得直接升级为 `implemented`。

### Story

旧 Story pack 继续继承父 RFC 状态。RFC-6101 的 A-D 仅保留为公共边界切换和历史删除证据，不再声称内部 legacy runtime 已经零可达。RFC-6201 新增少量 Story A-D，分别负责四大 contract、canonical IR、五阶段接线和最终退役验收。旧 Story 的“已实现”段落只代表历史证据，不改变这里的继承状态。

## 未完成原因矩阵

| 类别 | 现存条目 | 没有标记完成的原因 | 处理方式 |
|---|---|---|---|
| 前置契约未闭合 | P2.1-P4.2 及其 RFC | 局部代码存在，但未形成当前硬分叉所需的唯一公共契约，且部分依赖已被 RFC-6101 替代 | 保留历史设计，统一 `deferred`，不继续补旧验收 |
| 目标已废弃 | P2.4、P5.1、RFC-2401、RFC-4401、RFC-4406、RFC-5102、RFC-5103、RFC-5303 | 目标要求保留旧 facade、旧 Markdown 或兼容 gate，与硬分叉产品边界冲突 | `superseded`，只保留历史证据和替代链接 |
| 实现存在但边界漂移 | P4.3、P4.4、P5.2、P5.3 及对应 RFC | 代码/测试已经有局部交付，但父级依赖仍引用 deferred/superseded contract，缺少 RFC-6201 重新验收 | `deferred`，待新 contract 完成后按能力重新验收 |
| 当前主线未收口 | P6.1、RFC-6101、RFC-6201、RFC-6201 Story B-D | 公共入口已切换，但内部 source/runtime registry、legacy stage/standardize 实现和部分 legacy fixture 基线仍未完成迁移 | 保持 `in-progress`，每批用专属 contract/golden/security 测试验收；已完成能力不得倒退回旧兼容基线。2026-09 后续批次：footnote 标准化已迁入 normalize-stage contract（`src/stages/normalize/footnotes.ts`，输出逐字不变，旧 `src/elements/footnotes.ts` 已删），旧 callout 算法 `src/elements/callouts.ts` 已删除（`tests/contract/legacy-callout-retirement.test.ts` 锁定），heading 标准化已迁入 `src/stages/normalize/headings.ts`（旧 `src/elements/headings.ts` 已删，`tests/contract/heading-normalize-stage.test.ts` 锁定），旧 math facade（`src/elements/math.ts` / `math.core.ts` / `math.full.ts` 及后续删除的 `math.base.ts`）已删除（`tests/contract/legacy-math-facade-retirement.test.ts` 锁定，raw-latex 已迁 recover stage、small-images 持本地 LaTeX alt 常量），image 标准化规则已迁入 `src/stages/normalize/images.ts`（旧 `src/elements/images.ts` 已删，`isBase64Placeholder` 抽出 `src/utils/image-placeholders.ts`，`tests/contract/image-normalize-stage.test.ts` 锁定），role-based block/list 标准化规则已迁入 `src/stages/normalize/blocks.ts`（`src/standardize.ts` 仅导入 spread，无兼容别名，`tests/contract/block-normalize-stage.test.ts` 锁定，算法本体替换未完成），heading title normalization 亦已迁入 `src/stages/normalize/headings.ts`（`standardizeHeadingTitles`，行为与调用时序不变，无兼容别名，`tests/contract/heading-normalize-stage.test.ts` 锁定，算法本体替换未完成），divider 清理（`removeOrphanedDividers`）亦已迁入 `src/stages/normalize/cleanup.ts`（`footnotes.ts` 改从 cleanup 导入，normalize-stage 零反向依赖 standardize.ts，`tests/contract/cleanup-normalize-stage.test.ts` 锁定，算法本体替换未完成），注释清理函数 `removeHtmlComments` 亦已迁入 `src/stages/normalize/cleanup.ts`（`tests/contract/cleanup-normalize-stage.test.ts` 锁定，算法本体替换未完成），空白标准化函数 `standardizeSpaces` 亦已迁入 `src/stages/normalize/whitespace.ts`（行为与调用时序逐字不变，无兼容别名，`tests/contract/whitespace-normalize-stage.test.ts` 锁定，算法本体替换未完成），尾部 heading 清理函数 `removeTrailingHeadings` 亦已迁入 `src/stages/normalize/headings.ts`（显式 debug 参数，无兼容别名，`tests/contract/trailing-heading-normalize-stage.test.ts` 锁定，算法本体替换未完成），空元素清理（`removeEmptyElements`，仅 debug 参数显式化）亦已迁入 `src/stages/normalize/cleanup.ts`（`tests/contract/remove-empty-elements-normalize-stage.test.ts` 锁定，算法本体替换未完成），br 清理（`stripExtraBrElements`，仅 debug 参数显式化）亦已迁入 `src/stages/normalize/cleanup.ts`（`tests/contract/strip-extra-br-normalize-stage.test.ts` 锁定，算法本体替换未完成），空行清理函数 `removeEmptyLines`（移除空白/零宽文本节点、折叠换行与多余空格、清理块级元素空白边界、inline 元素空白外移并在 inline 间补空格，跳过 pre/code 子树，私有 helpers `moveWhitespaceOutside`/`isFootnoteRef`/`isTightInline` 一并迁入）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/whitespace.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名），fail-closed 证据为 `tests/contract/remove-empty-lines-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数与 helpers、normalize-stage 零导入 standardize、无兼容别名，并覆盖 pre/code 跳过、空白边界清理、inline 间补空格、punctuation/footnote/tight-inline 规则、debug 日志与调用顺序；边界迁移，算法本体替换未完成），自定义元素清理函数 `replaceCustomElements`（逆序处理带连字符的非-inline、非-SVG 元素，创建 div、转移 children 并替换节点）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/custom-elements.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名，`tests/contract/replace-custom-elements-normalize-stage.test.ts` 锁定，算法本体替换未完成），span 转换函数 `convertDataAsSpans`（DATA_AS_ALLOWED 闭集、span[data-as] 转真实元素并 transferContent）与 `convertBlockSpans`（Tailwind/display block span 转 p）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），`tests/contract/convert-spans-normalize-stage.test.ts` 锁定，算法本体替换未完成），layout table 解包函数 `unwrapLayoutTables`（跳过含 thead/tfoot/th/caption 的数据表，仅检查 direct cells，单一非空 cell 且唯一 block child 时以该 child 替换 table）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/tables.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变，无兼容别名，`tests/contract/unwrap-layout-tables-normalize-stage.test.ts` 锁定，算法本体替换未完成），bare span 解包函数 `unwrapBareSpans`（逆序处理无属性 span、转移 children、element.normalize 合并文本）亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变——stripUnwantedAttributes 之后、unwrapSpecialLinks 之前，无兼容别名，`tests/contract/unwrap-bare-spans-normalize-stage.test.ts` 锁定，边界迁移而非算法替换），drop cap 合并函数 `standardizeDropCaps`（span[data-caps="initial"] 与相邻 `<small>` 合并文本，否则原地 unwrap span，模块私有 child-transfer helper `unwrapInPlace` 等价于 standardize.ts 的 `unwrapElement`，不反向导入 standardize）亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法、计数、element.normalize 与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 首步调用显式传 debug 且步骤名与顺序不变，无兼容别名，`tests/contract/standardize-drop-caps-normalize-stage.test.ts` 锁定，边界迁移而非算法替换），五阶段与 standardize 其余 legacy 算法仍在迁移中 |

## 外部输入输出与内部管线

### 外部输入

| 输入 | 进入边界 | 是否可扩展 | 说明 |
|---|---|---|---|
| HTML 字符串 | `read` 的 Node/hard-fork adapter | 基础入口 | 通过注入或 Node parser 变成 engine-owned Document |
| 标准 DOM `Document` | `read` 的 browser/node adapter | 基础入口 | 不取得宿主全局；先 clone/ownership，再交给 source contract |
| `url` 与解析器端口 | `ReadOptions` | 基础设施参数 | 只用于 URL 解析、source 选择和相对资源归一化 |
| CLI 文件、stdin、HTTP(S) 响应 | CLI 输入层 | CLI 扩展 | CLI 负责读取，管线只接收字符串/Document；网络失败转结构化 source failure |
| extractor/API 结果 | Source adapter | 可增减扩展 | 必须先归一成 `SourceDocument`，不得把旧 response 传入 application |
| rules/handlers 注册数据 | rule compiler / handler registry | 可增减扩展 | 只能引用已发布 handler，不允许远程可执行代码 |

### 外部输出

| 输出 | 产生边界 | 是否可扩展 | 说明 |
|---|---|---|---|
| `ReadResult` | `read` | 基础公共契约 | `success` 携带 validated Profile；`failure` 只携带结构化错误/issues |
| `ExportDocumentResult` | `exportDocument` | exporter 扩展点 | `commonmark/gfm/obsidian/html/plain`，结果为 `success/lossy/failure` |
| CLI stdout/文件 | CLI adapter | CLI 扩展 | 只投影 canonical Profile 或 exporter 结果，不定义第二套 renderer |
| website worker/playground 输出 | website adapter | 宿主扩展 | 复用公共 `read/exportDocument`，不消费 legacy response |
| diagnostics/provenance | read/export result 内 | 基础设施输出 | 可查询但不改变 Profile 语义；不得携带原始敏感页面内容 |

### 内部管线分层

```text
public adapter / CLI / website
  -> ReadInput + ownership/clone
  -> SourceDocument + source failure
  -> find -> recover -> filter -> normalize
  -> ValidatedDocumentProfile
  -> exporter registry -> ExportDocumentResult
```

**基础设施管线**：输入所有权与 clone、五阶段顺序、attempt lifecycle、cancellation、diagnostics/provenance、validator、sanitizer、确定性、资源限制和安全门禁。这些不能由站点或格式扩展改变。

**可增减扩展区域**：Source adapter、规则包、已发布 handler 家族、Profile 行为登记、exporter 格式和各自 capability/degradation。扩展只能通过四大 contract 接入，不能新增 legacy alias、DOM-to-string 中间真相或第二套 orchestrator。

## 文档漂移修复范围

本轮已处理以下现役漂移：

1. README 不再把 `defuddle/compat`、`defuddle/full`、legacy default class 或 `format: 'markdown'` 当作现役 API。
2. CLAUDE.md 不再引用 `src/index.full.ts`、旧 UMD 入口或 legacy 默认类规则。
3. PRD/RFC/Story 索引明确区分“公共边界已切换”和“内部 legacy 迁移未完成”。
4. 2026-09-23 审计文件保留为历史快照，并明确不再是当前状态来源。

## 当前代码漂移清单

以下结论由 `rg -n "helpers/legacy-(facade|defuddle)" tests --glob '*.ts'` 复核，并逐项排除了只在注释或静态自检样例中出现的文本：

- **现役 legacy helper import 已清零**：机械搜索当前只命中 `tests/contract/no-legacy-test-helpers.test.ts` 的拒绝样例、`tests/full-bundle.test.ts` 的历史说明和 `tests/integration/extractor-stage-contracts.test.ts` 的迁移说明；均不是运行时依赖。
- **历史 helper 本体已删除**：`tests/helpers/legacy-facade.ts`、`tests/helpers/legacy-defuddle.ts` 的路径由静态契约锁定为不存在。
- **有意保留的静态守护/历史说明，不构成现役依赖**：`tests/contract/no-legacy-test-helpers.test.ts`、`tests/full-bundle.test.ts` 以及各 contract 测试中的拒绝断言。它们必须继续验证“生产代码和现役 contract tests 不得重新导入 helper”，不能因文本命中而删除。
- **extractor stage 三分类 legacy 判别已收口（RFC-6201 增量，本轮完成）**：`src/sources/extractor-stage.ts` 均坍为 `selector`（携带 `matched` 标志）/ `html` 二值 contract，生产零消费的 legacy diagnostics 数组已删除；`ExtractionSession` 分发同步简化，运行时行为、失败策略与公共 `read` 语义不变。专属验收：`tests/integration/extractor-stage-contracts.test.ts`（含非法 selector 传播用例），全量 `npm test`（168 文件 / 1271 测试）与全部 lint 门禁通过。concrete extractor legacy runtime、standardize 与五阶段内部 legacy DOM 算法仍属剩余范围。

在 source/runtime、stage/standardize 和剩余 legacy fixtures 清零前，不把 RFC-6201、P6.1 或五阶段 legacy runtime 标记为完成；也不得通过更新旧 compatibility expected/golden 来掩盖漂移。下一轮实现按 extractor/runtime source contract、stage ports、standardize 与 fixture/intermediate golden 顺序迁移，并在每组 canonical contract 验收后删除对应旧依赖。

## 验收证据

当前工作区已通过：

```text
npm run typecheck
npm test  # 183 个测试文件 / 1428 个测试全部通过
```

Story A 的新增专属 contract tests 与 hard-fork golden 已通过；Story B 的 canonical extraction/policy facts/async extractor/sync attempt/canonical 空文档与异常 fallback 子步骤，以及 Story C 的 stage input（canonical metadata）与 stage export 边界子步骤也已通过专属测试。Story D 第 1、2、3、5 批已分别删除 session-level legacy projection、迁移 website worker/playground、删除生产 `src/defuddle.ts` 和旧 compatibility/migration/legacy-new rollback 材料；第 4 批已迁移 extractor options、平台 adapter、fixture/intermediate golden、性能/schema fallback 与 extractor stage integration，新增并验收 media Profile contract（7/7）、media removal contract（1/1）、behavior coverage（18/18）和 capability report；source stage adapter 已迁入 `src/sources`，runtime 输出已冻结为 `SourceExtractorOutput` 结构边界，concrete registry 已隔离到 `extractor-registry-provider.ts` 并由静态/行为 contract 锁定；normalize port 已改由 `StageHost.standardizeContent` 能力接线，`BaseExtractor` 与全部现役 concrete extractor 的输出类型已改用 `src/sources/contracts` 的 `SourceExtractorOutput`（type-only import），`ExtractorResult`/`ExtractorVariables`/`ExtractedContent` 旧返回类型依赖清零，`src/types/extractors.ts` 已整体删除，`ConversationMessage`/`ConversationMetadata`/`Footnote` 迁入 extractor-local contract `src/extractors/conversation-contracts.ts`（对话 extractor 与 extractor-xss 测试专用，不进入 Profile/source contract），测试中仅为返回值形状的 `ExtractorResult` 使用已改用 `SourceExtractorOutput`；`tests/contract/base-extractor-contract.test.ts` 已改为 fail-closed 断言旧模块不存在、生产 `src` 零导入旧路径与已删除结果类型、对话 contract 可导入。`npm run typecheck`、相关类型/行为/DOM/module-boundary/innerHTML lint 与定向 canonical tests 通过；旧 callout 算法 `src/elements/callouts.ts`（`standardizeCallouts`）已删除，fail-closed 证据 `tests/contract/legacy-callout-retirement.test.ts`；旧 math facade（`src/elements/math.ts` / `math.core.ts` / `math.full.ts`）已删除，fail-closed 证据 `tests/contract/legacy-math-facade-retirement.test.ts`（锁定旧 facade 与 `math.base` 不存在、生产零引用、无悬挂 alias，并锁定 raw-latex 位于 recover stage、small-images 持有本地 LaTeX alt 常量）。image 标准化规则（`imageRules`）已从 `src/elements/images.ts` 原样迁入 `src/stages/normalize/images.ts`（仅调整相对 import），`isBase64Placeholder` 抽出到 `src/utils/image-placeholders.ts` 供 normalize/removal 两侧共用，`tests/contract/image-normalize-stage.test.ts` fail-closed 锁定旧文件不存在、生产 `src` 零引用、无悬挂 alias 与关键 imageRules/placeholder 行为。role-based block/list 标准化规则（paragraph/list/listitem role div 及专属 `StandardizationRule` 类型）已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/blocks.ts`（`blockRules`，行为与顺序逐字不变），`tests/contract/block-normalize-stage.test.ts` fail-closed 锁定旧 standardize.ts 不再包含这些 selector、生产 `src` 中这些 selector 仅归属 normalize stage，并覆盖 paragraph/list/ordered-list/nested-list/listitem 真实行为（边界迁移，算法本体替换未完成）。divider 清理函数 `removeOrphanedDividers` 已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（行为与调用顺序逐字不变，`footnotes.ts` 改从 cleanup 导入，normalize-stage 零反向依赖 standardize.ts，`tests/contract/cleanup-normalize-stage.test.ts` 锁定，算法本体替换未完成）。注释清理函数 `removeHtmlComments` 亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（行为与调用时序逐字不变，同一 contract 测试锁定，算法本体替换未完成）。空白标准化函数 `standardizeSpaces`（递归替换文本节点 `\xA0` 为普通空格，跳过 pre/code/SVG 子树）已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/whitespace.ts`（行为与调用时序逐字不变，仅改 import，无兼容别名），`tests/contract/whitespace-normalize-stage.test.ts` fail-closed 锁定旧 standardize.ts 不再定义该函数、nbsp 替换算法本体仅归属 whitespace 模块、normalize-stage 零导入 standardize，并覆盖 nbsp 替换、pre/code/SVG 跳过与嵌套文本递归（边界迁移，算法本体替换未完成）。尾部 heading 清理函数 `removeTrailingHeadings`（自底向上移除其后无有意义内容的 trailing headings，含父级内容递归判断）已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/headings.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名），`tests/contract/trailing-heading-normalize-stage.test.ts` fail-closed 锁定旧 standardize.ts 不再定义该函数与算法本体、normalize-stage 零导入 standardize，并覆盖尾部 heading 删除、遇后续有意义内容停止、嵌套父级内容判断、debug 日志参数与调用步骤（边界迁移，算法本体替换未完成）。空元素清理函数 `removeEmptyElements`（deepest-first 移除空元素，保留 ALLOWED_EMPTY_ELEMENTS、逗号 span div 特例与 NBSP 语义，`br` 视为空 spacer）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeExtractorOutput` 与 `standardizeContent` 两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/remove-empty-elements-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数且无兼容别名、normalize-stage 零导入 standardize，并覆盖空元素删除、ALLOWED_EMPTY_ELEMENTS 保留、逗号 span div、NBSP 保留、br spacer、深度优先、debug 日志与调用时序。br 清理函数 `stripExtraBrElements`（连续 `<br>` 最多保留两个，删除块级兄弟之间的 spacer `<br>` 组与块尾 `<br>`，pre/code 子树在 spacer 扫描中保护，私有 helper `skipWhitespace` 负责空白兄弟扫描）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/cleanup.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeExtractorOutput` 与 `standardizeContent` 两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/strip-extra-br-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数且无兼容别名、normalize-stage 零导入 standardize，并覆盖连续 br 上限、块级兄弟/块尾 br 删除、pre/code 保护、空白兄弟扫描、debug 计数日志与两条调用路径时序；边界迁移，算法本体替换未完成）。空行清理函数 `removeEmptyLines`（移除空白/零宽文本节点、折叠换行与多余空格、清理块级元素空白边界、inline 元素空白外移并在 inline 间补空格，跳过 pre/code 子树，私有 helpers `moveWhitespaceOutside`/`isFootnoteRef`/`isTightInline` 一并迁入）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/whitespace.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，无兼容别名），fail-closed 证据为 `tests/contract/remove-empty-lines-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数与 helpers、normalize-stage 零导入 standardize、无兼容别名，并覆盖 pre/code 跳过、空白边界清理、inline 间补空格、punctuation/footnote/tight-inline 规则、debug 日志与调用顺序；边界迁移，算法本体替换未完成）。自定义元素清理函数 `replaceCustomElements`（逆序处理带连字符的非-inline、非-SVG 元素，创建 div、转移 children 并替换节点）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/custom-elements.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/replace-custom-elements-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数且无兼容别名、normalize-stage 零导入 standardize，并覆盖 div 替换与 children 转移、逆序嵌套处理、inline/SVG/非连字符元素保留、替换 div 不携带旧属性、debug 日志与调用顺序；边界迁移，算法本体替换未完成）。span 转换函数 `convertDataAsSpans`（DATA_AS_ALLOWED 闭集、span[data-as] 转真实元素并 transferContent）与 `convertBlockSpans`（Tailwind/display block span 转 p）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法、`Document` 参数与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支两处调用均显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/convert-spans-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该两函数与 DATA_AS_ALLOWED、normalize-stage 零导入 standardize、无兼容别名，并覆盖 allowed/unsupported data-as、大小写不敏感、属性不转移与 children 转移、Tailwind/display block span 转 p、空内容与 inline span 保留、debug 日志与调用顺序；边界迁移，算法本体替换未完成）。layout table 解包函数 `unwrapLayoutTables`（跳过含 thead/tfoot/th/caption 的数据表，仅检查 direct cells，单一非空 cell 且唯一 block child 时以该 child 替换 table）也已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/tables.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变，无兼容别名），`tests/contract/unwrap-layout-tables-normalize-stage.test.ts` fail-closed 锁定旧 standardize.ts 不再定义该函数、normalize-stage 零导入 standardize、无兼容别名，并覆盖 layout table 解包、数据表保留、多 cell/inline-only/multi-child 保留、nested table 与 direct cell 边界、debug 日志与调用顺序（边界迁移，算法本体替换未完成）；bare span 解包函数 `unwrapBareSpans`（逆序处理无属性 span、转移 children、element.normalize 合并文本）亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 非-debug 分支显式传 debug 且步骤名与顺序不变——stripUnwantedAttributes 之后、unwrapSpecialLinks 之前，无兼容别名，`tests/contract/unwrap-bare-spans-normalize-stage.test.ts` 锁定，边界迁移而非算法替换）；drop cap 合并函数 `standardizeDropCaps`（span[data-caps="initial"] 与相邻 `<small>` 合并文本，否则原地 unwrap span，模块私有 `unwrapInPlace` 等价于 standardize.ts 的 `unwrapElement`）亦已从 `src/standardize.ts` 原样迁入 `src/stages/normalize/spans.ts`（算法、计数、element.normalize 与调用时序逐字不变，仅将 module-level `_debug` 改为显式 debug 参数，`standardizeContent` 首步调用显式传 debug 且步骤名与顺序不变，无兼容别名），fail-closed 证据为 `tests/contract/standardize-drop-caps-normalize-stage.test.ts`（断言旧 standardize.ts 不再定义该函数、normalize-stage 零导入 standardize、spans 模块使用私有 unwrap helper、无兼容别名，并覆盖 small 合并、原地 unwrap、嵌套内容、其他属性 span 保留、debug 日志与调用顺序；边界迁移而非算法替换）。剩余为 standardize 实现本体、五阶段内部其他 legacy DOM 算法与其他 legacy tests/fixtures；全量 `npm test` 已通过 `185` 个测试文件、`1451` 个测试。
