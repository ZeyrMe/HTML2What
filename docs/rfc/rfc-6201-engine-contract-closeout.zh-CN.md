# RFC-6201：新引擎四大契约收口与 legacy 编排退役

状态：`implemented`（2026-09-27 最终收口，见第 0 节）  | 父 PRD：[P6.1](../prd/p6-1-hard-fork-new-engine.zh-CN.md)  | 唯一执行 RFC  | 当前边界审计：[2026-09-26](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)

替代范围：P2.1-P5.3 中仍有效的契约内容统一并入本 RFC；P2.4、P5.1 及其兼容 RFC 已 `superseded`。

Story 拆分：[RFC-6201 Story pack](../stories/stories-6201-engine-contract-closeout.zh-CN.md)

## 0. 最终收口（2026-09-27）

- Story A、B、C、D 均已 `implemented`；P6.1、RFC-6101、RFC-6201 与 Story A-D 状态同步为 `implemented`。Story C 最终模块边界 contract 随提交 `5f2c151` 通过：七个 terminal module 不回连 application session/ports/public/source/exporter/concrete DOM，迁移期 ownership 命名清理完成。
- 唯一行为基线：hard-fork `manifest.json` 与 `full-manifest.json`（209 fixture × 5 格式 = 1045 entry，845 success / 200 lossy，`failedFixtures=[]`）加上 capability/degradation final summary，构成唯一 active Profile/golden/capability 基线；`tests/expected`、旧 compatibility gate、family migration/dual-run harness、legacy/new rollback 材料均已删除并有 fail-closed contract。
- 主 Agent 独立验证：Node 全量 320/320 文件、2269/2269 tests；JSDOM 全量 320/320 文件、2268 passed + 1 skipped（唯一 skip 为 JSDOM 无法构造 12,000 层深树的测试环境能力边界，不是产品回归）；typecheck、lint:types、lint:behaviors、lint:boundaries、lint:module-boundaries、lint:innerhtml、release:check、release:drill、git diff --check 全部通过。Store D 保留普通 release rollback drill。
- Out-of-scope residual（不阻塞 RFC-6201）：RFC-4201 resource channel ABI 与 LWN 日期时区偏移属于独立 residual/独立 Story。
- 本文以下各节（含 Story C 的长批次记录与第 5 节“当前事实与未完成原因”）均为历史批次快照，其“仍为 in-progress / 仍未完成”的表述只反映对应批次时点，不代表当前状态。

## 1. 决策

项目是硬分叉产品，不保留上游 Defuddle、旧公共 API、旧 Markdown 字节输出或旧运行时的技术兼容承诺。RFC-6201 只负责把已经切换的公共边界落实到完整生产管线，不恢复任何 facade、dual-run、旧 golden 或版本兼容门禁。

目标拓扑只有一条：

```text
public adapter
  -> read(input, options)
  -> SourceDocument
  -> find -> recover -> filter -> normalize
  -> ValidatedDocumentProfile
  -> exportDocument(profile, options)
```

`DefuddleResponse`、旧 extractor response、旧 selector/retry 投影和旧 Markdown compatibility report 都不属于目标拓扑。

## 2. 四大核心契约

### 2.1 Public API

现役稳定入口是 `read(input, options?)` 与 `exportDocument(profile, options?)`。root、browser、node 三个 package entry 只暴露新入口及其公共类型（历史上曾含 `./hardfork` 入口，已删除）。

必须满足：

- 结果使用结构化 success/lossy/failure union；旧 `Defuddle` default class、`compat`、`full`、`DefuddleResponse` 和旧 option alias 不可导入、不可运行时恢复。
- 当前公共 options 闭集仅为 `url`、`diagnostics`、`parseHtml`；`useAsync` 等旧开关必须退役或在 Source policy 中重新定义。当前 RFC 不把 `AbortSignal`/cancellation 暴露为稳定公共字段；内部 cancellation 仍是基础设施能力。
- `read` 不把 DOM、selector、HTML 中间结果暴露给调用方。
- package exports、类型消费、CLI、website worker/playground 必须使用同一 `src/api/*` 公共入口；存在第二套 `src/public/*` 或 `src/hard-fork/*` 消费面即视为未完成。

### 2.2 Profile

`ValidatedDocumentProfile` 是管线和 exporter 之间唯一的文档真相，必须是 DOM-free、带 schema version 的闭集：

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

必须满足：

- validator 对缺失版本、旧 response、旧 ABI、未知字段 fail closed。
- canonicalizer 是 DOM/SourceDocument 到 Profile 的唯一转换点；不得由 exporter 或 application 猜测字段。
- 新语义必须同时有行为矩阵、validator、capability 声明、golden 和 degradation 证据。

### 2.3 Source

所有 HTML、DOM、站点 extractor 和异步 API 结果先归一为 `SourceDocument`，再进入五阶段。source adapter 负责输入所有权、clone、URL、权限、完整性和失败策略。

必须满足：

- adapter 只能返回 `SourceDocument` 或结构化 source failure；selector、content HTML、API payload 不是 application response。
- `SourceExtractor`、`SourceExtractorOutput`、`SourceExtractorOptions` 的结构契约只有一份定义，生产代码不得依赖 `_base.ts`、旧 adapter 或旧 runtime 名称。
- API/站点适配失败必须走显式 policy；不得隐式回退到 legacy extractor pipeline。

### 2.4 Exporter

exporter 只接受已验证 Profile，不访问原网页 DOM、站点 extractor、规则订阅或用户记忆。格式闭集为 `commonmark`、`gfm`、`obsidian`、`html`、`plain`。

必须满足：

- 输出为 success/lossy/failure union。
- capability matrix 对每个 Profile node 声明 `exact`、`approximate` 或 `unsupported`，loss 必须有 diagnostics。
- 新 golden 以 Profile 为输入；旧 Markdown expected、209 legacy golden 和 compatibility report 只可作为历史材料。

### 2.5 边界判定

四大 contract 的外部输入、外部输出、可扩展区域和基础设施管线由[2026-09-26 边界审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)统一定义。RFC-6201 不再新增第五种中间真相：DOM 属于 source/stage adapter，Markdown 属于 exporter 输出，诊断、计时、取消、validator、规则编译和 release smoke 属于基础设施。任何新能力必须明确落入 Public API、Profile、Source 或 Exporter 之一，并补齐专属 contract、行为矩阵和 golden/capability 证据。

## 3. 内部边界与不变式

### 3.1 Canonical IR

application 不再组装 `DefuddleResponse`。五阶段使用明确的 canonical stage input/output；阶段可以持有 DOM-facing adapter，但不得把旧 response 伪装成 canonical Profile。

### 3.2 ExtractionSession

Session 只保留 clone、input ownership、cancellation、diagnostics、timing 和 attempt lifecycle。旧 metadata schema、fallback body、隐式 selector/retry、hidden/partial/low-score 兼容重试必须删除，或重写为显式 source/discovery/recovery policy，并有独立 contract。

### 3.3 五阶段

`src/core/pipeline/orchestrator.ts` 是调度基础设施；`src/stages/ports.ts` 只负责窄 contract 接线。算法归属阶段目录：

```text
find -> LocatedContent
recover -> RecoveredContent
filter -> FilteredContent
normalize -> ValidatedDocumentProfile
export -> CanonicalStageExport / ExportResult
```

阶段基础设施（observer、clock、cancellation、timing、null-root/skip 语义）保留；legacy DOM 算法必须逐步迁入阶段或 handler，并通过新 contract 验收。

### 3.4 门禁边界

保留输入校验、DOM ownership、sanitizer、validator、错误模型、确定性、性能和安全门禁。删除 legacy Markdown compatibility gate、旧 Profile/handler compatibility gate、dual-run diff、rollback flag、migration harness 和旧 release compatibility report。正常候选版本的发布 rollback drill 属于发布基础设施，继续保留。

## 4. 执行顺序

执行顺序固定为 A -> B -> C -> D；每个 Story 必须先有专属 contract/golden，再改生产代码，最后由主 Agent 独立验收并以 Conventional Commit 收口。

P6.1 的兼容退役项不是额外第五类产品 contract，而是落在四大核心和基础设施里的有序删除批次：

| 退役/替换事项 | 唯一归属 | 执行 Story | 验收边界 |
| --- | --- | --- | --- |
| 旧公共入口与 response projection | Public API | D-1 | package exports、类型与运行时均不能重新导入旧入口 |
| 旧 Markdown/output compatibility layer | Exporter | D-2 | 新 exporter 只消费 validated Profile；旧字节 golden 不再是 gate |
| 旧 extractor/runtime adapter | Source | B、D-3 | source 直接产出 SourceDocument/结构化 failure；无旧 runtime 转换路径 |
| 旧版本兼容 gate | 基础设施（仅删除兼容职责） | D-4 | 删除旧 schema/ABI 兼容检查；保留输入安全、validator、错误和确定性门禁 |
| migration harness、dual-run、迁移回滚材料 | 基础设施（仅删除迁移职责） | D-5 | 删除迁移期双轨工具；正常 release rollback drill 保留 |
| legacy fixture/intermediate golden | Profile + Exporter | D-6 | 新 Profile/exporter golden、capability/degradation report 成为唯一行为基线 |

此映射把“删兼容”限定为删除特定旧消费者、旧输出与迁移机制，不扩大成删除 sanitizer、DOM ownership、安全校验、可复现构建或正常发布回滚等基础设施。

### Story A：冻结四大契约与新 golden

状态：`implemented`

冻结 Public API、Profile、SourceDocument、Exporter 的唯一类型和拒绝旧输入的 contract；建立 Profile/exporter golden manifest、capability matrix 和 loss diagnostics。

验收：`tests/contract/hard-fork-contract.test.ts`、`tests/contract/hard-fork-golden.test.ts` 及 RFC-6201 contract；typecheck、build、Node/JSDOM、package exports/release smoke 通过。

### Story B：收口 canonical application/source 边界

状态：`implemented`

完成 ExtractionSession 的剩余 attempt/retry 语义拆解；让 source/extractor 直接产出 SourceDocument/SourceExtractorOutput；删除 application projection、旧 response assembly、旧 runtime/adapter 和隐式重入。

当前已验收：公共 `read`、ConversationExtractor、canonical attempt helpers、`BaseExtractor`/`_base.ts`、`extractor-adapter.ts`、旧 `extractor-runner.ts` 路径均已收口或删除；`readDocument` source URL contract、CLI/website hard-fork host 统一和 DOM-free `SourceFallbackPolicy` 均有 linkedom/JSDOM contract。最后一个 session 隐式文档交换已在提交 `adde9a9` 收口：schema.org fallback 生成的 sanitized clone 只作为显式 `Document` 输入传给 retry/sanitize，`session.doc` 永不替换，`replaceWorkingDocument` 与 `finally` 恢复路径均已删除；schema fallback 与 canonical attempt policy contract 在 Node/JSDOM 各 15/15 通过。Story B 的 typecheck、静态 lint、Node 全量 264/2081 与 release-drill 6/6 均通过；全量 JSDOM 仍有 9 个既有跨 DOM pending 失败，列入独立缺陷，不阻塞本 Story 定向验收。

### Story C：让五阶段直接使用新 contract

状态：`implemented`（2026-09-27 最终收口：最终模块边界 contract 随提交 `5f2c151` 通过；七个 terminal module 不回连 application session/ports/public/source/exporter/concrete DOM。以下批次段落为历史快照，其“仍为 in-progress / 剩余”表述只反映对应批次时点。）

逐阶段删除 ports 中的 legacy DOM 编排和 response wrapper，算法归属 `find/ recover/ filter/ normalize/ export` 阶段目录。先完成接线边界，再替换算法本体；不得用文件搬迁冒充算法替换。

当前已验收：canonical stage input/export、find/filter/recover/normalize/export 的部分编排边界；`src/stages/find/index.ts`、`src/stages/recover/index.ts`、`src/stages/filter/index.ts` 三个零消费 facade 与 `src/stages/normalize/pipeline.ts`、`src/stages/normalize/index.ts` 均已删除，现役 normalize 编排归 `src/stages/normalize/stage.ts`。本轮又删除 `build-content.ts` 中仅服务旧 Markdown bridge 的 `%%DEF*%%` token 保护/还原族，并以 fail-closed contract 锁定；同时将 find scoring fallback 收紧为显式 `minScore=50`，低于阈值时结构化返回 `null`，由 `tests/contract/find-stage-locate.test.ts` 独立锁定；`removeHtmlComments`、`removeOrphanedDividers`、`removeEmptyElements`、`stripExtraBrElements`、`replaceCustomElements`、`removeObsoleteElements`、`removeTrailingHeadings`、heading title/nav processing、special-link heading detection、metadata-block recover、media recover、code recover、math recover、callout recover、normalize URL resolution、normalize SVG 与 normalize tables family 的全树/selector 扫描已分别改为 stage-native 局部遍历，并由 normalize/recover contract 锁定无旧实现残留和边界行为（URL 行为——base、escaped quote、fragment、srcset comma/descriptors、invalid URL——逐项保持不变，由 `tests/contract/normalize-url-resolution.test.ts` 锁定）。本批将 `removeHiddenElements` 的嵌套 `querySelectorAll('*')` + 每元素后代查询改为显式栈的单次先序收集/逆序标记传播与批量删除；MathML 严格后代保护、隐藏 sibling 清理、DOM 后端 class selector 语义及 12,000 层深树均由 `tests/contract/hidden-filter-stage.test.ts` 锁定。隐藏过滤、small-images 与 find-hidden-content 定向契约 Node 30/30 通过，JSDOM 29 通过、1 项深树 fixture 因 JSDOM 自身无法构造该深度而跳过；全量 Node 264 文件/2085 测试通过，JSDOM 全量仍为同一组 9 项既有失败（2075 通过、1 跳过），未新增失败。callout 的 protected-root 检查也已改为候选自身到祖先链的局部遍历，无可执行 `closest`；对应 callout local-walk + handler contract 在 Node/JSDOM 各 14/14，通过 typecheck 与静态 lint。`recoverCodeFamily` 的剩余 `closest` 与 `pre.querySelector('code')` 已改为保留 self/strict-parent/rootless guard 语义的局部祖先检查及首个后代 `<code>` 先序遍历；code local-walk、family switch、recover pipeline 定向 contract Node/JSDOM 16/16。headings contract 在 Node/JSDOM 定向集合 59/59；special-links contract 在 Node/JSDOM 15/15；tables family 由 `tests/contract/standardize-tables-normalize-stage.test.ts` 与 `tests/contract/unwrap-layout-tables-normalize-stage.test.ts` 在 Node/JSDOM 独立锁定 25/25。最新 math protected-container 批次又将 `closest('pre, code, template')` 替换为候选自身到祖先链的局部检查；四个 math contract 在 Node/JSDOM 各 30/30，独立全量 Node 264 文件/2088 测试通过，JSDOM 为 2078 通过、1 跳过、同一组 9 项既有失败。之后 media protected-ancestor 批次将 template/noscript/processed-media 三处祖先 selector 改为局部 parent walk；四个 media contract 在 Node/JSDOM 各 37/37，typecheck、lint、release:check 与 release-drill 通过；最近 footnote template protected-root 批次将 `closest` 改为 self-inclusive local walk，8 个相关 contract 在 Node/JSDOM 各 56/56，typecheck/lint/release checks 通过且本批没有重跑全量测试。最新 role block/list 批次将 `blocks.ts` 三个 transform 的后代/首个后代查询改为模块私有 `childNodes` 遍历，保留 root exclusion、DFS document order、mutation snapshot、精确 role/class token 与嵌套列表行为，外层 `blockRules.selector` dispatch 不变；新增 fail-closed contract。六个 block/elements/drop-caps/tables/normalize-pipeline contract 在 Node/JSDOM 各 68/68，typecheck、五项 lint、`release:check` 通过；全量 Node 264/2091 通过。全量 JSDOM 2081 通过、1 跳过、同一组 9 项既有失败。剩余是 recover 其余 family、normalize 其他算法本体及 ports 内 residual DOM 语义。

最新 picture-rule 批次将 `imageRules` 的 `picture` transform 改为模块内 `childNodes` DFS，快照收集后代 `source` 与首个 `img`，保留 document order、嵌套 wrapper、srcset/src 提升、最佳 source 选择和 source 删除语义；`image-normalize-stage` contract 在 Node/JSDOM 各 14/14，typecheck、五项 lint、`release:check` 与 release drill 通过；全量 Node 264/2093 通过，JSDOM 2083 通过、1 跳过、同一组 9 项既有失败。剩余是 recover 其余 family、normalize 其他算法本体及 ports 内 residual DOM 语义。

紧接的 image candidate helper 批次将 `containsImage`/`findMainImage` 的后代 selector 扫描改为共享 `childNodes` DFS/tag-set 筛选，保留 root 自身识别、picture → img → video → source → fallback 优先级、占位图过滤、空 alt 规则和 document order；`findCaption`、其他 image rules 和公共 contract 未改。`image-normalize-stage` Node/JSDOM 各 16/16，typecheck、五项 lint、`release:check` 与 release drill 通过；全量 Node 264/2095 通过，JSDOM 2085 通过、1 跳过、同一组 9 项既有失败。剩余仍是 recover family、normalize residual algorithms、Profile/golden rebaseline、subscript/superscript 证据及 JSDOM 既有失败。

最新 image caption helper 批次将 `findCaption` 的 figcaption、caption class/attribute、alt fallback、sibling caption 与文本节点扫描改为 root-scoped `childNodes` DFS；保留 root exclusion、document order、image self-skip、caption 去重和既有 fallback 优先级。新增 `image-normalize-stage` fail-closed contract，Node/JSDOM 各 17/17；typecheck、五项 lint、`release:check` 与 release drill 通过；全量 Node 264/2096 通过，JSDOM 2086 通过、1 跳过、同一组 9 项既有失败。该批未改变公共 contract；剩余仍是 recover family、normalize residual algorithms、Profile/golden rebaseline、subscript/superscript 证据及 JSDOM 既有失败。

2026-09-27 filter metadata 局部遍历收口：`removeByContentPattern` 的 metadata 单遍候选循环改为 root-scoped `childNodes` DFS；`pre/code` 保护改为 bounded `parentElement` walk，短 prose/heading、图片、链接和 block-child 检查改为局部谓词与后代遍历，保留 root exclusion、document order、日期/read-time/category/byline gate 和 diagnostics。Node/JSDOM 定向 content-pattern/filter/boundary 各 `26/26`，fixtures/intermediate golden `211/211`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `feec120`。Story C、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 filter boundary-time 局部遍历收口：standalone time/date 子块的候选收集从 `querySelectorAll('time')` 改为 root-scoped `collectDescendantElements(mainContent, isTimeElement)`，保留 time 自身、inline/p wrapper 上溯、边界位置与 word gate、document order 和 diagnostics。Node/JSDOM content-pattern/filter-pipeline 各 `31/31`，fixtures/intermediate golden `242/242`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `25d185e`。全量 Node `304/305` 文件、`2234/2236` 测试仅有既有 release-drill tarball evidence 漂移；Story C、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 filter metadata-list 局部遍历收口：blog metadata list 子块的 `ul/ol/dl` 候选、`#footnotes` ancestor 和直属 `li/dd` 收集改为 root-scoped `childNodes`/`parentElement` 遍历，保留 list 类型、数量/边界位置、heading/colon 排除、短项/标点 gate、嵌套 wrapper document order 和 diagnostics。Node/JSDOM content-pattern/filter-pipeline 各 `38/38`，fixtures/intermediate golden `249/249`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `84ddb8e`。全量 Node 的既有 release-drill tarball evidence 漂移不变；Story C、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 filter breadcrumb 局部遍历收口：section breadcrumb/back-navigation 子块的 `div/span/p/a[href]` 候选、首个 heading、block 后代、bare-anchor paragraph ancestor 与嵌套 link 查询改为 stage-local root-scoped `childNodes`/`parentElement` 遍历，保留 URL/path、parent-index、first-heading order、root exclusion、prose-link 保护和 diagnostics 语义。Node/JSDOM content-pattern/filter-pipeline 各 `43/43`，fixtures/intermediate golden `254/254`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `8211905`。Story C、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 filter trailing-external-link 局部遍历收口：trailing external link list 子块的 heading/list/item-link 收集和 trailing sibling/ancestor 检查改为 root-scoped `childNodes`/`parentElement` 遍历，保留 `pageHost`/URL 基础设施、heading-next-sibling、LI 数量、external-host、link-text ratio、last-meaningful-block 和 diagnostics 语义。Node/JSDOM content-pattern/filter-pipeline 各 `46/46`，fixtures/intermediate golden `257/257`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `7f4486d`，随后以 `4f93570` 修复 helper 的 TS7022 类型推断；Story C、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 filter related-posts 局部遍历收口：trailing related-posts 子块的 paragraph 内 link 收集改为 root-scoped `collectDescendantElements(p, isLinkWithHref)`，保留 last direct-child、HR/BR boundary、SECTION/DIV/ASIDE 分类、link-density、标点过滤和 diagnostics 语义。Node/JSDOM content-pattern/filter-pipeline 各 `51/51`，fixtures/intermediate golden `262/262`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `9da0a70`；Story C、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 filter trailing-thin-section 局部遍历收口：尾部瘦节子块的 SVG 后代收集、标题后代和内容元素判断改为 stage-local `childNodes` predicate，保留 totalWords gate、footnotes/HR 边界、25 词断点、15% 阈值和 diagnostics；提交 `5d81e17`。主 Agent 独立验收 Node/JSDOM 定向 contract 各 `56/56`，fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 通过。

2026-09-27 filter trailing-thin-section 跨 DOM 修正：独立 JSDOM 验收发现 SVG `tagName` 大小写差异，`isSvgElement` 改用 `localName.toLowerCase() === 'svg'` 并补 fail-closed 回归，提交 `a4e327a`。主 Agent 独立串行全量 Node `305/305` 文件、`2261/2261` 测试通过；JSDOM `305/305` 文件、`2260` 通过、`1` 个深树 fixture 跳过；release drill、typecheck、五项静态 lint 与 `release:check` 全部通过。Story C、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 filter newsletter-signup sections local-walk：newsletter signup sections 的 `div/section/aside` 候选从 root-wide selector 改为 root-scoped `childNodes` DFS，`pre/code` 保护改为 bounded `parentElement` walk；保留 60 词 gate、parent walk-up、root 边界、diagnostics 和删除时机。Node/JSDOM 定向 contract 各 `67/67`，fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过；提交 `5bcd04a`。本批仍属于 Story C，Story C/D、RFC-6201 与 P6.1 保持 `in-progress`。

2026-09-27 filter newsletter-signup lists local-walk：newsletter signup lists 的 `ul` 候选从 root-wide selector 改为 root-scoped `childNodes` DFS，保留 30 词 gate、root exclusion、diagnostics、删除时机和 `break` 语义。Node/JSDOM 定向 contract 各 `72/72`，fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过；提交 `a057900`。本批仍属于 Story C，Story C/D、RFC-6201 与 P6.1 保持 `in-progress`。

2026-09-27 filter author/contact local-walk：author/contact 子块的 `div/section` 候选、label descendants 和 mailto contact 检查改为 root-scoped `childNodes` DFS 与局部谓词；保留 2..40 词、near-end 位置、label/contact gates、walk-up、diagnostics 和删除时机。Pi run 因重复 bash 自测循环取消，主 Agent 独立验收 Node/JSDOM 定向 contract 各 `78/78`、fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过；提交 `a3270c7`。本批仍属于 Story C，Story C/D、RFC-6201 与 P6.1 保持 `in-progress`。

2026-09-27 filter author/share widget local-walk：author/share 子块的 `p/span/div` 候选和“排除图片头像后的内容元素”检查改为 root-scoped `childNodes` DFS 与局部谓词；保留 SHARE_AUTHOR_LABEL、15 词 parent walk-up、content protection、diagnostics 和删除时机。Node/JSDOM 定向 contract 各 `84/84`，fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过；提交 `8f41efc`。本批仍属于 Story C，Story C/D、RFC-6201 与 P6.1 保持 `in-progress`。

2026-09-27 filter boilerplate/trailing-non-content local-walk：`removeByContentPattern` 的该子块将 `p/div/span/section` 候选从 root-wide selector 改为 root-scoped `childNodes` DFS，并将 `pre/code` 保护改为 bounded `parentElement` walk；保留 boilerplate regex、root exclusion、target-position gate、trailing cascade、diagnostics 与 removal timing。Node/JSDOM 定向 contract 各 `61/61`，fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过；提交 `ccac04b`。本批仍属于 Story C，Story C/D、RFC-6201 与 P6.1 保持 `in-progress`。

最新 cover-image helper 批次将 `removeCoverImage` 的后代图片收集、figure 祖先与 figcaption 后代判断改为 root-scoped `childNodes` 局部遍历；保留 querySelector 的 root exclusion、document order、首次匹配、captioned figure 保留和最高分辨率 URL 返回语义。`media-cover-image-local-walk` 与既有 media contract 在 Node/JSDOM 定向集合各 14/14；typecheck、五项 lint、`release:check` 与 release drill 通过。该批未重跑全量 Node/JSDOM，公共 contract 未改变，剩余项和 9 个既有 JSDOM pending 失败不变。

最新 media dedup helper 批次将 `pickBestImage` 的 picture 祖先判断，以及 `deduplicateMediaImages` 的 figure/img/noscript/figure ancestor、相邻 lazy-load 图片和 lightbox sibling anchor 扫描改为 root-scoped `childNodes`/`parentNode` 局部遍历；保留 root exclusion、document order、`:scope > a[href]` 直子语义、figure grouping、noscript/figure 排除、adjacency、lightbox 去重和 resource registry。`media-deduplicate-local-walk` 与 media 相关 contract 在 Node/JSDOM 定向集合各 53/53；typecheck、五项 lint、`release:check` 与 release drill 通过。Pi 的相关全量范围为 1159/1160，唯一失败是预先存在的 LWN 日期断言；本批未新增失败，公共 contract 未改变。

最新 build-content layout-table 批次将 `flattenLayoutTables` 的 table/row/cell 收集从 root-wide `querySelector*`/`closest` 改为模块内 `childNodes` DFS 与 `parentElement` ownership 判断；保留 root exclusion、document order、嵌套 data table 隔离、single-column 判定和 replacement 语义。新增 `build-content-layout-table-local-walk` fail-closed contract；Node/JSDOM 三个 layout-table contract 共 28/28 通过，typecheck、五项 lint、`release:check` 与 release drill 通过。提交 `286dc64`；Story C/D 与 P6.1 仍为 `in-progress`，全量回归基线未因本批次改写。

最新 build-content inline-code 批次将 `normalizeInlineCodeMarkup` 的 code、pre ancestor 与 styled descendant 扫描改为 `childNodes` DFS 和 `parentElement` 祖先遍历；保留 root exclusion、document order、pre 保护、marker 序列化和 inline code 改写语义。新增 `build-content-inline-code-local-walk` fail-closed contract；Node/JSDOM 与 hard-fork/code 定向集合均 13/13 通过，typecheck、五项 lint、`release:check` 通过。提交 `6f505ae`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍为 `in-progress`。

最新 build-content Gmail comment 批次将 `normalizeGmailCommentContent` 的 `.gmail .comment-content` 收集改为基于 `childNodes`/静态 children 快照的显式 DFS，保留严格 Gmail ancestor、root exclusion、document order、direct-div 分块和 DOM 重建语义。新增 `build-content-gmail-local-walk` fail-closed contract；Node/JSDOM 与 source/golden 定向集合均 13/13 通过，typecheck、五项 lint、`release:check` 通过。提交 `4700d60`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍为 `in-progress`。

最新 build-content pre-clean 批次将 `preClean` 的 wbr/style/script、脚注 backlink、checkbox 和 callout title 收集从 root-wide selector 改为单次 `childNodes` 局部遍历与静态 removal batch；保留 root exclusion、document order、checkbox 大小写语义、callout title evidence 和后续三个 normalize helper 的调用顺序。新增 `build-content-pre-clean-local-walk` fail-closed contract；Node/JSDOM 与 callout/golden 定向集合均 16/16 通过，typecheck、五项 lint、`release:check` 通过。提交 `00320d8`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍为 `in-progress`。

最新 build-content footnote 批次将 `liftFootnotes` 的 fnref、definition list、definition sup/backlink 收集改为共享 `childNodes` 前序局部遍历；保留 root exclusion、`#footnotes` 直属 ol、直属 li 定义、nested li 内容、label/refMap 和 canonicalize 顺序。新增 `build-content-footnotes-local-walk` fail-closed contract；Node/JSDOM 与 footnote/golden 定向集合均 32/32 通过，typecheck、五项 lint、`release:check` 通过。提交 `fdeb69e`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍为 `in-progress`。

最新 normalize element-dispatch canonical rename 批次（2026-09-27）：生产 normalize dispatch 的 `standardizeElements` 已统一改为 `normalizeElements`，同步更新 pipeline step、recover/normalize 归属说明和两个 contract 文件名；规则顺序、root exclusion、selector skip、transform 行为未改。新增生产 `src` 旧名零可达 fail-closed contract。Node/JSDOM 元素 dispatch 相关 6 个 contract 各 `64/64`，typecheck、五项静态 lint、`release:check`、旧名扫描与 `git diff --check` 全部通过；提交 `3387ca0`。Story C/D 与 P6.1 仍为 `in-progress`。

### Story D：退役旧材料并切换最终基线

状态：`implemented`

### 2026-09-27 审计补充

- Story C 的 `ports/application` 审计没有发现可安全删除的实际 legacy 编排运行时代码；retry/fallback 矩阵、schema.org fallback、sync/async source routing 和 error/empty-document shape 仍属于现役基础设施或冻结行为，需由后续 Profile/golden 证据裁决。
- Story D 已删除 6 个零引用的迁移期 intermediate golden，并以 `tests/contract/rfc-6201-intermediate-golden-retirement.test.ts` 锁定目录、引用和 pipeline 不可达；正常 release rollback drill 保留。
- D-6 能力/降级最终汇总已实现于 `src/exporters/capabilities/final-summary.ts`，并从公共 `src/exporter-capabilities.ts` 导出。它只接受五格式闭集，重算 entry/status/degradation totals，并将 registry descriptor 与 manifest 的 `kind:strategy` 逐项交叉校验；任何格式、条目、策略、descriptor 或 summary 漂移均 fail closed。`tests/contract/capability-degradation-final-summary.test.ts` 加上既有 capability contract 共 40/40 定向通过；GFM 与 Obsidian table claim 已从 `html-passthrough` 修正为 `plain-text`，未改 full-manifest。
- 本轮独立验收 5 个 contract 文件/21 测试、Node 全量 312/2167、JSDOM 全量 312 文件/2166 通过/1 skip、typecheck、五项静态 lint、release:check、release:drill 全部通过；RFC 仍因 residual algorithm/Profile/golden/capability 证据未闭合而保持 `in-progress`。

按以下顺序删除并锁定：

1. 旧公共入口与旧 response projection；
2. 旧 exporter/Markdown compatibility layer；
3. 旧 extractor/runtime adapter；
4. 旧版本兼容 gate；
5. migration harness、dual-run diff 与 rollback material；
6. legacy fixture/intermediate golden，迁移到新的 Profile/golden/capability 基线。

前 1-5 项的生产退役已大部分完成，并有 fail-closed contract；本轮已完成宿主入口统一以及旧 fixture/intermediate 活动 gate 退役。subscript/superscript 专项证据和当前 Node/JSDOM 回归已通过，不再是阻塞项。正常 release rollback 不在删除范围内。

2026-09-27 Store D 最终材料边界收口：残余扫描确认旧版本兼容 gate、family migration/dual-run harness、legacy/new rollback 材料、`tests/expected/intermediate` 与旧 golden 活动 gate 均零可达且由 fail-closed contract 锁定；历史 Markdown expected 已于提交 `2b4a821` 删除；唯一残余引用（`text-policy.ts` dual-run 注释）已删除（提交 `9e7dd7c`）。canonical hard-fork manifest/full-manifest 与 capability/degradation final summary 宣布为唯一 active 行为基线。Store D 定向 6 文件 36/36、release-pipeline/release-drill 11/11、typecheck、五项 lint、`release:check`、`release:drill`、`git diff --check` 全部通过；全量基线 Node 318/2258、JSDOM 2257/2258+1 skip。普通 release candidate rollback drill 完整保留。Store D 关闭；RFC 剩余阻塞仅剩 Story C 的 residual algorithm/Profile/golden 证据。

## 5. 当前事实与未完成原因（历史快照，截至 2026-09-27 早期批次）

> 本节及下表为历史批次快照：表中“仍未闭合”的 residual 算法、normalize 算法本体与 Profile/golden 证据均已由后续批次与提交 `5f2c151` 最终收口完成；当前状态以第 0 节“最终收口（2026-09-27）”为准。

截至当时独立基线：Node 为 **306 个测试文件 / 2126 个测试全部通过**；JSDOM 为 **306 个测试文件、2125 通过、1 个深树 fixture 跳过、无失败**。本轮 full-manifest 定向 contract 在 Node/JSDOM 各 3/3，release pipeline 5/5，release drill 6/6，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 全部通过。较早批次记录的 9 项 JSDOM 失败已由后续批次消除或转为唯一明确的深树跳过，不再作为当前失败计数。

仍未完成不是因为回归失败，而是缺少以下最终证据：

| 未完成项 | 当前原因 | 完成证据 |
| --- | --- | --- |
| 五阶段 residual 算法 | find scoring fallback 已收紧并 fail closed；media、code、math、callout、footnote recover 的候选/保护性 selector 扫描已替换为局部遍历；`raw-latex.ts` 仅保留跨工作 root 的 document-wide MathJax/KaTeX script 环境门禁。recover family 算法本体、其他阶段 residual algorithms 与新 Profile 行为矩阵/golden 仍未闭合 | stage contract + 行为矩阵 + 新 Profile golden |
| normalize 算法本体 | `removeHtmlComments`、`removeOrphanedDividers`、`removeEmptyElements`、`stripExtraBrElements`、`replaceCustomElements`、`stripUnwantedAttributes`、flatten block collection、special-link anchor/heading collection、obsolete-element removal、bare-span unwrapping、drop-cap traversal、span conversion、permalink-anchor traversal、heading title/nav processing、trailing-heading collection、URL resolution family（urls.ts root-scoped 子树遍历 + `<base href>` 显式 document 先序遍历）、SVG family（svg.ts 的 root/descendant/style/non-rendered ancestor 局部遍历）和 tables family（tables.ts 的 descendant/structural-cell 局部遍历）已完成算法替换；多个 cleanup/normalize 模块仍为原算法 | normalize replacement contract + golden |
| legacy fixtures/intermediate golden | implemented | 已建立并启用全量 hard-fork digest 基线：209 个 HTML fixture × 5 个 exporter = 1045 条 entry，`failedFixtures=[]`，845 success / 200 lossy，degradation 分类已汇总；旧 fixture/intermediate 测试、canonical/intermediate 产物和更新脚本已删除，release pipeline 已切换到 hard-fork golden。历史 Markdown expected 已于提交 `2b4a821` 删除，不再存在非活动候选材料 | 新 manifest 由 `tests/contract/hard-fork-full-manifest.test.ts` 锁定；旧 gate id、旧 golden 根和旧更新脚本均有 fail-closed 证据 |
| subscript/superscript 证据 | 已补齐独立 fixture、五种 exporter Profile/golden、manifest entry 和 fail-closed capability contract；Node/JSDOM 各 11/11，exporter/capability contract 14/14 | 已满足 Story D 专项证据；已并入最终 capability/degradation 汇总 |
| JSDOM 全量回归 | 当前串行全量为 2260 通过、1 个 12,000 层深树 fixture 跳过、无失败；跳过原因是 JSDOM 自身无法构造该深度，不是生产行为失败 | 保留 skip 原因证据，并在最终 rebaseline 中明确深树 fixture 的后端能力边界 |

2026-09-27 normalize element-dispatch contract hardening：`normalizeElements` 删除 `fastCheck`/`hasMatchingDescendant` 死路径和未消费的 `element` 元数据，`StandardizationRule.transform` 改为必填；候选收集、声明顺序、`:has()` selector-error skip 与 pre-transform snapshot 语义由新增 fail-closed/行为 contract 锁定。主 Agent 独立验收 Node/JSDOM 定向 contract 各 `17/17`，hard-fork/intermediate golden `3/3`，typecheck、五项静态 lint、`release:check`、release drill `6/6` 及 `git diff --check` 通过；提交 `cda29fe`。该批未改变 golden 期望或父级状态，Story C、Story D、RFC-6201、P6.1 继续为 `in-progress`。

2026-09-27 source contract async-switch retirement：审计确认 `SourceExtractor`、registry provider 与 stage discriminated union 是 canonical Source 基础设施；将 `ExtractionOptions.useAsync` 从生产 `src/` 清除，改为仅内部使用的 `disableAsyncSources`，保留同步/异步 source 能力并把禁用策略显式化。新增 `src/` legacy 标记零出现 fail-closed contract，公共旧字段拒绝测试继续作为负例。主 Agent 独立验收受影响 Node/JSDOM 测试各 `66/66`，source fallback/golden `14/14`，typecheck、五项静态 lint、`release:check`、release drill 和 `git diff --check` 通过；提交 `f0d85b6`。该批不改变 golden 或父级状态，Story C/D、RFC-6201、P6.1 继续为 `in-progress`。

2026-09-27 normalize layout-table unwrap contract closeout：`unwrapLayoutTables` 的 strict-descendant snapshot、structure-hint exclusion、直属 structural-cell 判定、单 block replacement 和 mutation guard 已明确为 canonical stage contract；删除 legacy 搬运说明并新增无 selector/旧 dispatch 依赖的 fail-closed 与嵌套 snapshot 行为 contract。主 Agent 独立验收 Node/JSDOM tables contract 各 `27/27`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 通过；提交 `a6d8102`。`standardizeTables` 主 family 仍为独立 residual，父级状态不变，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize table-standardization contract closeout：`standardizeTables` 的 remove-empty/unwrap-single-column 两步顺序、candidate snapshot、nested-table isolation、direct-cell 判定和 combined debug count 已固化为 canonical contract；删除 legacy/migrated 归属说明，新增无旧 dispatch 依赖及嵌套 mutation 行为回归。主 Agent 独立验收 tables/elements/unwrap/pipeline contract Node/JSDOM 各 `53/53`，typecheck、五项静态 lint、`release:check`、release drill 和 `git diff --check` 通过；提交 `dbf925c`。该批未改变 golden 或父级状态，footnotes 仍为独立 residual，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize footnotes contract closeout：`standardizeFootnotes` 已确认是 canonical stage-native pass，root-scoped local walk、定义/引用合并、canonical `fnref`/`fn` 重写及消费源移除由 fail-closed 与行为契约锁定；Node footnotes 相关 10 个 contract 文件/23 个测试全过，主 Agent 独立重跑 local-walk `4/4`、typecheck 与 `git diff --check`，执行 Agent 报告全量 Node `2188/2191`、release-drill `6/6` 和五项 lint 全绿。当前 contract 曾明确为单次 normalize 调用，重复调用幂等性在该批时仍是 residual（后已于提交 `b5083a0` 收口，见下文）；LWN extractor published 日期偏移另立 Story。未修改 golden 或父级状态，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize obsolete-elements contract closeout：`removeObsoleteElements` 已确认无 runtime/dispatch/DOM-library 依赖，使用 root-scoped 显式 child recursion；新增大小写不敏感 object/embed/applet 匹配及文本/注释跳过行为 contract，保留 root exclusion 与 fallback 子树移除。主 Agent 独立验收 Node/JSDOM 各 `14/14`，全量 Node `314/2193`、JSDOM `314/2192` + 1 skip，typecheck、五项 lint、`release:check`、release-drill 与 `git diff --check` 通过；提交 `3ba362b`。未修改 golden 或父级状态，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize headings contract closeout：`standardizeHeadingTitles`、`removePermalinkAnchors`、`removeTrailingHeadings` 与 heading rules 已确认是 canonical stage-native local-walk 实现；清除 7 处 legacy/migrated/unchanged/left-for-later 说明，新增 H1→H2 后 title re-read 与空 metadata title 行为 contract。Node/JSDOM headings + serialization 定向集合 `30/30`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `7975fad`。既有 permalink class 子串与 script/style textContent 边界保持不变，未修改 golden 或父级状态，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize spans contract closeout：`convertDataAsSpans`、`convertBlockSpans`、`standardizeDropCaps`、`unwrapBareSpans` 已确认无旧 runtime/dispatch/selector-engine/dom-adapter 依赖，全部使用 root-scoped preorder/postorder local walk；删除迁移叙事并新增 import surface fail-closed contract。Node/JSDOM 三个 spans contract 各 `45/45`，typecheck、五项 lint、`release:check`、release-drill 与 `git diff --check` 通过；提交 `d7fe863`。未修改 golden 或父级状态，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize URL contract closeout：`resolveRelativeUrls` 已确认是 canonical stage-native pure function，显式处理 subtree descendants 与 document-level first `<base>`，保留 href/src/srcset/poster、fragment、invalid-base fallback 和 empty-url no-op 语义；删除 historical/session migration 说明并新增 2 个行为 contract。Node/JSDOM URL+pipeline 各 `26/26`，typecheck、五项 lint、`release:check`、release-drill 与 `git diff --check` 通过；提交 `1901cdb`。未修改 golden 或父级状态，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize flatten contract closeout：`flattenWrapperElements` 已确认是 canonical stage-native three-pass local recursion，callout ancestor guard 以 flatten root 为界，嵌套 block 解包与 mutation order 保持不变；清除 legacy/migration 说明并新增无 selector/runtime/dispatch/engine 依赖 contract。Node/JSDOM flatten + callout 各 `15/15`，typecheck、五项 lint、`release:check`、release-drill 与 `git diff --check` 通过；提交 `3ead099`。未修改 golden 或父级状态，Case 6 root 外 nesting-depth 与 LWN 日期 residual 保持记录，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

2026-09-27 normalize whitespace contract closeout：`normalizeSpaces` 与 `removeEmptyLines` 已确认无旧 runtime/dispatch/selector/session/ports 依赖，root/document 输入边界与 inline/block spacing 行为由新增 contract 锁定；删除 legacy ownership 叙事并保留 footnote marker、tight inline、pre/code/SVG 与跨 DOM fallback 语义。Node/JSDOM whitespace + pipeline 各 `34/34`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 通过；提交 `ac7f5e7`。未修改 golden 或父级状态，LWN 时区 residual 另行跟踪，Story C/D、RFC-6201、P6.1 继续 `in-progress`。

## 6. 完成判定

只有同时满足以下四项，P6.1、RFC-6101、RFC-6201 才能标记 `implemented`（2026-09-27 已全部满足，证据见第 0 节“最终收口”）：

1. **contract**：四大公共契约只有一份定义，旧输入 fail closed；
2. **runtime**：生产入口只连接 canonical source、五阶段和 Profile/exporter；
3. **retirement**：旧入口、旧输出、旧 adapter、旧版本 gate、migration/rollback 材料均不再可达；
4. **rebaseline**：新 golden、capability matrix、行为矩阵和发布证据成为唯一验收基线。

文档状态必须同步更新到 P6.1、RFC-6101、Story A-D 和审计快照；局部批次完成不得提前关闭父级 RFC。
2026-09-27 recover code contract closeout：`recoverCodeFamily` 已确认是 canonical stage-native local-walk pass，保留 `code > pre`、template/protected ancestor、detached root、首个后代 `<code>` 和既有 language marker 语义；新增 fail-closed/行为 contract。主 Agent 独立验收 Node/JSDOM 定向集合 `20/20`，typecheck、五项静态 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `838d092`。handler 层 legacy 叙事、其他 recover family、Profile/golden rebaseline 仍未闭合，Story C/D、RFC-6201、P6.1 保持 `in-progress`。

2026-09-27 recover footnote contract closeout：`recoverFootnoteFamily` 与 `adoptExternalFootnotes` 已确认无旧 runtime/selector/host DOM 依赖；去除 RFC-440x/迁移叙事，并以 contract 锁定跨文档 root/null-root 拒绝、LaTeXML cleanup、template guard 与单次 root-wide scan。主 Agent 独立验收 Node/JSDOM 定向集合各 `22/22`，typecheck、五项静态 lint 与 `git diff --check` 通过；提交 `1d4e218`。重复调用幂等性在该批时仍属未完成项（后已于提交 `b5083a0` 收口，见下文），recover pipeline 同族 residual、最终 capability/golden rebaseline 仍是未完成项，不改变父级状态。
2026-09-27 recover raw-LaTeX contract closeout：raw LaTeX 包装已确认是 canonical stage-native local walk；修复 SVG/MathML `tagName` 大小写跨 DOM 保护缺陷，新增 template 子树保护并将 script gate 收敛为 `localName`。主 Agent 独立验收 Node/JSDOM raw-latex `10/10`、math family 各 `40/40`、hard-fork full-manifest 各 `3/3`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `1aaac5f`。未修改 golden；release-drill evidence 与 LWN 时区 residual 不属于本批，Store C 及父级状态不变。
2026-09-27 recover pipeline contract closeout：recover pipeline 已确认只依赖 canonical input、recover siblings、normalize footnotes 与 profile resources；清除 RFC-440x/ported/moved verbatim/legacy 接线叙事，并新增 import allowlist 与无 default/class export 的 fail-closed contract。主 Agent 独立验收 Node/JSDOM 各 `35/35`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 通过；提交 `9a16998`。normalize footnotes 的 interleave ownership、media/handler 同族 residual 及最终 rebaseline 仍未闭合，不改变 RFC-6201、Story C/D 或 P6.1 状态。
2026-09-27 recover media stage contract closeout：media recover stage 已确认无旧 runtime/selector 适配，保留 lazy/noscript/picture、URL/base policy、protected ancestors 与 resource bridge 行为；清除 RFC-4404/legacy migration 叙事。主 Agent 独立验收 Node/JSDOM 定向 11 文件各 `77/77`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 通过；提交 `41d9354`。media handler 的 legacy parity 叙述与 handler contract 仍待后续收口，不改变父级状态或 golden。
2026-09-27 recover media handler contract closeout：`media.recover` handler 已确认是 canonical recover 契约实现，保留 placeholder/missing-src、healthy picture/relative-src no-op、lazy attribute 消费、standalone noscript promotion、figure/real-image 资源去重与 sibling noscript 单次消费语义；清除 RFC-4404 Story A/B/C 与 `_resolveNoscriptImages`/parity 迁移叙事，新增 import allowlist、无 host-global/selector/default export/`any` 与公共入口零泄漏的 fail-closed contract。主 Agent 独立验收 Node/JSDOM media-handler `9/9`、media 定向 11 文件各 `77/77`，typecheck、五项 lint、`release:check` 和 `git diff --check` 通过。`evidence-reader.ts`/`evidence-contracts.ts` 的 Story A 叙事、`HandlerResult` resource channel（RFC-4201 开放问题）及最终 rebaseline 仍是 residual，不改变父级状态或 golden。

2026-09-27 media evidence contract closeout：`evidence-contracts.ts`/`evidence-reader.ts` 现以 RFC-6201 canonical media evidence 为唯一语义，DOM-only evidence、verified source priority、provenance 和 registry ownership 边界已固定；reader 不依赖 host globals 或 public re-export。`safeResolve` 对注入 resolver 异常 fail-closed 为 `relative-unresolved`，并由 `media-candidates.test.ts` 锁定。主 Agent 独立验收 Node/JSDOM 11 文件各 `81/81`，typecheck、lint:types、lint:behaviors、lint:boundaries、lint:module-boundaries、lint:innerhtml、release:check、release:drill、git diff --check 全部通过；代码提交 `fff020a`。未修改 golden/expected，RFC-4201 resource channel 仍开放；Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。

2026-09-27 callout contract closeout：callout evidence contracts、reader 与 recover handler 已按 RFC-6201 canonical 边界收口，去除 RFC-4405 Story C、legacy parity 和“旧 pass 字节兼容”叙事；现役 `verbatim` protection、title priority、standardized-shape skip 和 structural idempotency 未变。`callout-handler.test.ts` 新增 host-global/DOM-library import 与 runtime public API fail-closed 断言。主 Agent 独立验收 Node/JSDOM 4 文件各 `27/27`，typecheck、五项静态 lint、`release:check`、`release:drill`、`git diff --check` 全部通过；代码提交 `bb1bc1b`。未修改 golden/expected，不扩展 HandlerResult resource channel；RFC-6201、Story C/D 与 P6.1 仍为 `in-progress`。

2026-09-27 math contract closeout：math evidence contracts、reader 与 recover handler 已按 RFC-6201 canonical 边界收口，删除 RFC-4402 Story A/B、migration reader 与待 Story C 切换叙事；现役 `sourceKind: 'failed'`、representation priority、candidate/dedupe、`verbatim` protection 和算法保持不变。Node/JSDOM 5 个 math contract 文件各 `35/35`，typecheck、五项静态 lint、`release:check`、`release:drill`、`git diff --check` 全部通过；代码提交 `3727873`。未修改 golden/expected，不扩展 HandlerResult resource channel；RFC-6201、Story C/D 与 P6.1 继续 `in-progress`。

2026-09-27 footnote contract closeout：footnote reference/definition contracts、readers 与 recover handler 已按 RFC-6201 canonical 边界收口，删除 RFC-4405 Story A/B、family-switch 和 legacy orchestration 叙事；现役 `verbatim` protection、`definition-root` related-root channel、reference/definition linking、backlink cleanup、排序和 fail-closed 状态保持不变。新增 handler host-global/DOM-library/import/public-boundary 契约；Node/JSDOM 24 个相关 contract 文件各 `94/94`，typecheck、五项静态 lint、`release:check`、`release:drill`、`git diff --check` 全部通过；代码提交 `559e331`。未修改 golden/expected，不扩展 HandlerResult resource channel；RFC-6201、Story C/D 与 P6.1 仍为 `in-progress`。

2026-09-27 code contract closeout：code evidence contracts、reader 与 recover handler 已按 RFC-6201 canonical 边界收口，删除 RFC-4403 Story A/B、migration reader、待 Story C 切换和旧 port 叙事；现役 language evidence/conflict、line-number cleanup、Verso merge、CodeMirror header fallback、`verbatim` protection 与 marker 语义保持不变。新增 code handler import/host-global/public-boundary fail-closed 契约；Node/JSDOM 5 个 code contract 文件各 `38/38`，typecheck、五项静态 lint、`release:check`、`release:drill`、`git diff --check` 全部通过；代码提交 `344632c`。未修改 golden/expected，不扩展 HandlerResult resource channel；RFC-6201、Story C/D 与 P6.1 继续 `in-progress`。
2026-09-27 Store C wiring increment：`normalize` 已从 `src/stages/ports.ts` 的 adapter wiring 中移出，canonical stage contract 由 `src/stages/normalize/canonical-stage.ts` 持有；`src/application/canonical-stage-execution.ts` 显式构造 normalize host/input 并与剩余四端口组合。该批固定 null-root、skip、profile、cover-image 与异常传播语义，未改变算法和 golden。主 Agent 独立验收 Node/JSDOM 定向 3 个 contract 文件各 `31/31`，`npm run typecheck`、五项 lint 与 `npm run release:check` 全部通过；代码提交 `38f918f`。Store C 仍未完成：find/recover/filter/export 仍依赖 `createStagePorts`，`ports.ts` 及其测试边界尚不能删除；Story D、Profile/golden rebaseline 与最终迁移材料保持未完成。
2026-09-27 Store C export wiring increment：`export` 已从 `src/stages/ports.ts` 的 adapter wiring 中移出，canonical stage contract 由 `src/stages/export/canonical-stage.ts` 持有；`src/application/canonical-stage-execution.ts` 显式构造 export host/input 并与 canonical normalize 及剩余三端口组合。该批固定 null-root/skip fallback、sanitize/serialize、metadata/profile/removal/extractor merge 与异常传播语义，未改变算法和 golden。主 Agent 独立验收 Node/JSDOM 定向 4 个 contract 文件各 `31/31`，typecheck、五项 lint 与 `release:check` 全部通过；代码提交 `2618bbe`。Store C 仍未完成：find/recover/filter 仍依赖 `createStagePorts`，`ports.ts` 及其测试边界尚不能删除；Story D、Profile/golden rebaseline 与最终迁移材料保持未完成。
2026-09-27 Store C find wiring increment：`find` 已从 `src/stages/ports.ts` 的 adapter wiring 中移出，canonical stage contract 由 `src/stages/find/canonical-stage.ts` 持有；`src/application/canonical-stage-execution.ts` 显式构造 source reference/debug host，并将 find 与 canonical normalize/export、recover/filter 组合。该批固定 contentSelector、scored fallback、data-defuddle/schema.org refinement、profile/log、source envelope、null-root/skip 与异常传播语义，未改变算法和 golden。主 Agent 独立验收 Node/JSDOM 7 个相关 contract 文件各 `58/58`，typecheck、五项 lint 与 `release:check` 全部通过；代码提交 `21434ff`。Store C 仍未完成：recover/filter 仍依赖 `createStagePorts`，`ports.ts` 及其测试边界尚不能删除；Story D、Profile/golden rebaseline 与最终迁移材料保持未完成。
2026-09-27 Store C recover wiring increment：`recover` 已从 `src/stages/ports.ts` 的 adapter wiring 中移出，新增 `src/stages/recover/canonical-stage.ts` 的 stage-native host/input/port contract；`src/application/canonical-stage-execution.ts` 直接组合 canonical find/recover/filter/normalize/export ports。该批锁定 metadata-block、footnote/callout/math/code/media 顺序、media resource bridge、source URL、null-root passthrough、changes envelope、profile step 与异常传播语义，未改变算法和 golden。主 Agent 独立验收 Recover 相关 Node/JSDOM 10 个 contract 文件各 `71/71`，`npm run typecheck`、五项 lint、`npm run release:check` 与 `git diff --check` 全部通过；代码提交 `0f6675e`。Store C 仍未完成：`ports.ts`/`createStagePorts` 空壳删除、Store D 退役与最终 Profile/golden rebaseline 仍待完成。
2026-09-27 Store C cleanup increment：删除 `src/stages/ports.ts` 与 `createStagePorts`，将 `PipelineAttemptInput`/`StageHost` 等共享契约迁入 `src/stages/canonical-input.ts`；五阶段生产组合不再有旧 ports import，活动边界测试改为验证 ports 模块不可达。主 Agent 独立全量 Node `318/2258`、JSDOM `2257/2258`（1 skip）通过，typecheck、五项 lint、`release:check` 与 `git diff --check` 全通过；代码提交 `bae98f7`。Store C wiring 已完成，Store D 的旧版本 gate、migration/rollback 材料和最终 Profile/golden rebaseline 仍未完成，RFC-6201 与 P6.1 不提前关闭。
2026-09-27 normalize footnotes 重复调用幂等性收口：`standardizeFootnotes` 的重复调用幂等 residual 已完成收口，normalize footnote 重复调用幂等性不再是未完成项；单次调用语义、canonical `fnref`/`fn` 输出与消费源移除行为保持不变。代码提交 `b5083a0`，另于提交 `e34a61a` 补充主 Agent fail-closed 多 canonical-looking sections 负例测试。主 Agent 独立验收：定向 Node/JSDOM 各 3 个文件 `14/14`；全量 Node `319/2263` 通过；JSDOM `319` 文件、`2262` 通过加 `1` skip；typecheck、五项 lint、`release:check`、`release:drill`、`git diff --check` 全绿。其余 recover/normalize residual、Profile/golden rebaseline 与 Store D 材料结论不变，Story C、RFC-6201、P6.1 继续 `in-progress`（Story D 已 `implemented`，保持不变）。
