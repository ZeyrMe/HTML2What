# RFC-6201 Story pack：四大契约收口与 legacy 编排退役

父 RFC：[RFC-6201](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md)  | 顺序：A -> B -> C -> D

> 本 pack 是当前唯一代码执行计划。旧 Story pack 的 `implemented` 段落只保留历史证据；状态继承父 RFC，不得把局部迁移误报为 RFC 完成。
>
> 输入输出、可扩展区域和基础设施管线的唯一边界见 [2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)。

## Story A：冻结四大契约与新 golden

状态：`implemented`

范围：Public API、Profile、Source、Exporter 的唯一公共类型、validator、capability matrix、loss policy 和 Profile/exporter golden。

交付：

- root/browser/node/hardfork 只暴露 `read` 与 `exportDocument`；
- `ValidatedDocumentProfile`、`SourceDocument`、`SourceExtractor`、Exporter contract 闭集；
- 旧 response、旧 ABI、未知 schema/version fail closed；
- 新 golden manifest 和 capability report 可重复生成。

验收：专属 contract、typecheck/build、Node/JSDOM、package exports、release smoke 全部通过。当前证据包括 `tests/contract/hard-fork-contract.test.ts`、`tests/contract/hard-fork-golden.test.ts`；状态已接受。

## Story B：canonical application/source 边界

状态：`implemented`

目标：让 application 和 source 只传递 canonical 对象，移除 session 中的 legacy response、隐式 retry 和旧 extractor runtime 语义。

分批交付：

1. 将 attempt clone、pre-context、live measurement、attempt policy 和 canonical stage execution 保持为内部 helper；
2. 删除 `DefuddleResponse` projection、session 重入和旧 response assembly；
3. 让 concrete extractor 直接实现 `SourceExtractor`，删除 `_base.ts`、旧 adapter 和旧 runner 名称；
4. 将保留的 retry/fallback 写成显式 policy，并用 DOM-free contract 固定触发与接受矩阵。

当前已完成：公共 `read`/ConversationExtractor canonical 路径、session 多个 helper 拆分、`BaseExtractor`/`_base.ts` 删除、`src/sources/execution.ts` source-owned execution、旧 `extractor-adapter.ts` 删除；本轮增加 `readDocument` source URL contract：explicit URL 会规范化无有效 `Document.URL` 的 linkedom 文档，缺少显式/文档 URL 的输入仍返回 `READ_INPUT_INVALID`，由 `tests/contract/read-source-url-fail-closed.test.ts` 在 linkedom/JSDOM 下锁定；CLI/website 已统一到 `src/hard-fork/*`，并由 `tests/contract/rfc-6201-host-entry-unification.test.ts` 锁定，website host/docs 不再转发 `useAsync`。async-first / 零词 async fallback 的隐式门控已收口为 DOM-free `SourceFallbackPolicy`（`src/sources/fallback-policy.ts`），legacy `useAsync` 仅在 Source policy 内重定义，由 `tests/contract/rfc-6201-source-fallback-policy.test.ts` 与 canonical async extraction contract 锁定。schema.org fallback 的最后一个隐式 session 文档交换也已删除：sanitized clone 通过显式 `Document` 参数传入 retry/sanitize，live working document 永不替换；`replaceWorkingDocument`、`finally` 恢复事务和 session 写回均不存在，由 `tests/contract/schema-org-fallback-host.test.ts` 与 `tests/contract/rfc-6201-canonical-attempt-policy.test.ts` 在 Node/JSDOM 各 15/15 锁定。提交 `adde9a9` 同步重建 release drill evidence；本 Story 的 typecheck、静态 lint、Node 全量 264/2081 与 release-drill 6/6 均通过。全量 JSDOM 仍有 9 个既有 pending 失败，但不属于 Story B 的定向契约缺口。

验收：`tests/contract/rfc-6201-canonical-attempt-*.test.ts`、source execution/provider contract、全量 typecheck/test/lint/release checks；最后由主 Agent 独立复跑。

## Story C：五阶段直接使用 canonical contract

状态：`in-progress`

目标：ports 只做阶段接线；算法归属阶段目录；阶段输出不再伪装成旧 response。

分批交付：

1. 固定 `find -> recover -> filter -> normalize -> export` 的 canonical 输入输出和 skip/null-root 语义；
2. 将 ports 内的 DOM 算法迁入对应 stage/handler，并保持 observer、clock、cancellation、timing 基础设施；
3. 逐个替换 legacy 算法本体，补齐行为矩阵、Profile validator、exporter capability 和 golden；
4. 删除重复 helper、反向依赖和无生产消费者的 facade。

当前已完成：canonical stage input/export、find/filter/recover/normalize/export 的若干编排边界；`src/stages/find/index.ts`、`src/stages/recover/index.ts`、`src/stages/filter/index.ts`、`src/stages/normalize/pipeline.ts` 与旧 `src/stages/normalize/index.ts` facade 均已删除，normalize 编排唯一归属 `src/stages/normalize/stage.ts`；本轮删除 `build-content.ts` 的 legacy Markdown token 保护/还原族，九个受影响 canonical fixture 已按新 Profile 行为重基线，并由 `tests/contract/hard-fork-no-legacy-tokens.test.ts` fail-closed 锁定；find scoring fallback 现在复用显式 `minScore=50`，低质量候选结构化返回 `null`，由 `tests/contract/find-stage-locate.test.ts` 锁定；`removeHtmlComments`、`removeOrphanedDividers`、`removeEmptyElements`、`stripExtraBrElements`、`replaceCustomElements`、`removeObsoleteElements`、`removeTrailingHeadings`、heading title/nav processing、special-link heading detection、normalize URL resolution、normalize SVG、normalize tables、metadata-block recover、media recover、code recover、math recover 与 callout recover 的全树扫描已改为 stage-native 局部遍历；本批 `removeHiddenElements` 也已从全树 selector 与逐元素后代查询改为显式栈遍历、逆序 MathML 标记传播和延迟批量删除。`tests/contract/hidden-filter-stage.test.ts` 覆盖无嵌套 selector、MathML 祖先保护/无关 sibling 清理、class token 的 DOM selector 语义及 12,000 层深树。隐藏过滤相关定向契约 Node 30/30、JSDOM 29 通过并跳过 1 个 JSDOM 无法构造的深树 fixture；全量 Node 264 文件/2085 测试通过，JSDOM 全量同一组 9 项既有失败、2075 通过且本批无新增失败。headings 专项 Node/JSDOM contract 为 59/59；special-links 专项为 15/15；tables 专项为 25/25。recover 的候选/保护性 selector 扫描已收口；仅 `raw-latex.ts` 保留 document-wide MathJax/KaTeX script 环境门禁。未完成的是 recover family 算法本体、新 Profile 行为矩阵/golden，以及其他阶段 residual algorithm，不是 recover selector 的局部遍历。

后续 code recover selector 收口批次：`recoverCodeFamily` 的 `closest('template')`、strict-parent `closest('[data-defuddle-code]')` 和每个 recovered `<pre>` 的 `querySelector('code')` 已换成局部祖先链与首个后代 `<code>` 的 document-order 遍历。contract 锁定无执行 selector/`closest`、rootless candidate 的既有 skip 结果、protected ancestor 与首个 nested code 的语言映射。code local-walk、family switch、recover-stage pipeline Node/JSDOM 定向测试 16/16；独立 Node 全量 264 文件/2087 测试通过；JSDOM 全量仍是已知 9 项失败（2077 通过、1 跳过），没有新增失败。

最新 normalize role block/list 批次：`src/stages/normalize/blocks.ts` 中三个 transform 的后代/首个后代查询改为模块私有 `childNodes` 遍历，严格保留 root exclusion、DFS document order、快照后变更、精确 role/class token 与嵌套列表处理；`blockRules.selector` 外层匹配和 dispatch 未改。新增 `tests/contract/block-normalize-stage.test.ts` 的 fail-closed 静态检查与 class-token 回归。block、elements、drop-caps、tables、normalize-pipeline 六个定向 contract 在 Node/JSDOM 各 68/68；typecheck 通过；独立全量 Node 264 文件/2091 测试通过。全量 JSDOM 为 2081 通过、1 跳过、9 项既有失败（input-preparation 属性大小写、sanitize unsafe-root、scoring threshold、两条 fixture、remove-empty-elements 两项、remove-empty-lines 两项），与已知失败集合相同。五项静态 lint 与 `release:check` 通过；release drill 需在该代码批次后单独重跑。Story C/D 与 P6.1 仍保持 `in-progress`。

最新 normalize picture-rule 批次：`imageRules` 的 `picture` transform 将 `source`/首个 `img` 的后代收集从 `querySelector(All)` 改为 `childNodes` DFS 快照，保留 document order、嵌套 wrapper、`selectBestSource`、srcset/src 提升和 source 删除语义；其他 image rules 未改。`tests/contract/image-normalize-stage.test.ts` 新增 fail-closed 静态检查和嵌套后代行为回归，Node/JSDOM 各 14/14；typecheck、五项 lint、release check/drill 通过。独立全量 Node 264 文件/2093 测试全部通过；JSDOM 2083 通过、1 跳过、同一组 9 项既有失败，无新增失败。Story C/D 与 P6.1 仍保持 `in-progress`。

紧接的 image candidate helper 批次：同一模块的 `containsImage`/`findMainImage` 改为共享 `childNodes` DFS 与 tag 集合筛选，保留 root 自身识别、picture → img → video → source → fallback 优先级、占位图过滤、空 alt 规则与 document order；`findCaption` 和其他 image rules 未改。`image-normalize-stage` contract 在 Node/JSDOM 各 16/16，typecheck、五项 lint、release check/drill 通过；独立全量 Node 264 文件/2095 测试全部通过；JSDOM 2085 通过、1 跳过、同一组 9 项既有失败，无新增失败。Story C/D 与 P6.1 仍保持 `in-progress`。

最新 image caption helper 批次：`findCaption` 的 figcaption、caption class/attribute、alt fallback、sibling caption 与文本节点扫描改为 root-scoped `childNodes` DFS；保留 root exclusion、document order、image self-skip、caption 去重和既有 fallback 优先级。新增 `image-normalize-stage` fail-closed contract；Node/JSDOM 定向测试各 17/17，typecheck、五项 lint、`release:check` 与 release drill 通过；独立全量 Node 264 文件/2096 测试全部通过；JSDOM 2086 通过、1 跳过、同一组 9 项既有失败，无新增失败。Story C/D 与 P6.1 仍保持 `in-progress`。

最新 cover-image helper 批次：`removeCoverImage` 的图片收集、figure 祖先判断和 figcaption 后代判断改为 root-scoped `childNodes` 局部遍历；保留 querySelector 的 root exclusion、document order、首次匹配、captioned figure 保留和最高分辨率 URL 返回语义。新增 `media-cover-image-local-walk` fail-closed contract；Node/JSDOM 定向集合各 14/14，typecheck、五项 lint、`release:check` 与 release drill 通过。该批未重跑全量 Node/JSDOM；既有 9 项 JSDOM pending 仍不变，Story C/D 与 P6.1 继续为 `in-progress`。

最新 media dedup helper 批次：`pickBestImage` 的 picture 祖先判断，以及 `deduplicateMediaImages` 的 figure/img/noscript/figure ancestor、相邻 lazy-load 图片和 lightbox sibling anchor 扫描均改为 root-scoped `childNodes`/`parentNode` 局部遍历；保留 root exclusion、document order、`:scope > a[href]` 直子语义、figure grouping、noscript/figure 排除、adjacency、lightbox 去重与 resource registry。新增 `media-deduplicate-local-walk` fail-closed contract；Node/JSDOM media 定向集合各 53/53，typecheck、五项 lint、`release:check` 与 release drill 通过。Pi 的相关全量范围为 1159/1160，唯一失败是预先存在的 LWN 日期断言；本轮没有新增失败。Story C/D 与 P6.1 仍为 `in-progress`。

验收：每个阶段的专属 contract + linkedom/JSDOM 定向回归；算法替换必须有新 Profile/golden 证据，单纯移动文件不算完成。

最新 build-content layout-table 批次：`flattenLayoutTables` 的 table/row/cell 收集从 root-wide `querySelector*`/`closest` 改为 `childNodes` DFS 与 `parentElement` ownership 判断；保留 root exclusion、document order、嵌套 data table 隔离、single-column 判定和 replacement 语义。新增 `tests/contract/build-content-layout-table-local-walk.test.ts` fail-closed contract；Node/JSDOM 三个 layout-table contract 共 28/28 通过，typecheck、五项 lint、`release:check` 与 release drill 通过。提交 `286dc64`；Story C/D 与 P6.1 仍保持 `in-progress`，全量回归基线未因本批次改写。

最新 build-content inline-code 批次：`normalizeInlineCodeMarkup` 的 code、pre ancestor 与 styled descendant 扫描改为 `childNodes` DFS 和 `parentElement` 祖先遍历；保留 root exclusion、document order、pre 保护、marker 序列化和 inline code 改写语义。新增 `tests/contract/build-content-inline-code-local-walk.test.ts` fail-closed contract；Node/JSDOM 与 hard-fork/code 定向集合均 13/13 通过，typecheck、五项 lint、`release:check` 通过。提交 `6f505ae`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍保持 `in-progress`。

最新 build-content Gmail comment 批次：`normalizeGmailCommentContent` 的 `.gmail .comment-content` 收集改为基于 `childNodes`/静态 children 快照的显式 DFS，保留严格 Gmail ancestor、root exclusion、document order、direct-div 分块和 DOM 重建语义。新增 `tests/contract/build-content-gmail-local-walk.test.ts` fail-closed contract；Node/JSDOM 与 source/golden 定向集合均 13/13 通过，typecheck、五项 lint、`release:check` 通过。提交 `4700d60`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍保持 `in-progress`。

最新 build-content pre-clean 批次：`preClean` 的 wbr/style/script、脚注 backlink、checkbox 和 callout title 收集从 root-wide selector 改为单次 `childNodes` 局部遍历与静态 removal batch；保留 root exclusion、document order、checkbox 大小写语义、callout title evidence 和后续三个 normalize helper 的调用顺序。新增 `tests/contract/build-content-pre-clean-local-walk.test.ts` fail-closed contract；Node/JSDOM 与 callout/golden 定向集合均 16/16 通过，typecheck、五项 lint、`release:check` 通过。提交 `00320d8`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍保持 `in-progress`。

最新 build-content footnote 批次：`liftFootnotes` 的 fnref、definition list、definition sup/backlink 收集改为共享 `childNodes` 前序局部遍历；保留 root exclusion、`#footnotes` 直属 ol、直属 li 定义、nested li 内容、label/refMap 和 canonicalize 顺序。新增 `tests/contract/build-content-footnotes-local-walk.test.ts` fail-closed contract；Node/JSDOM 与 footnote/golden 定向集合均 32/32 通过，typecheck、五项 lint、`release:check` 通过。提交 `fdeb69e`；本批未重跑全量 Node/JSDOM，Story C/D 与 P6.1 仍保持 `in-progress`。

## Story D：旧材料退役与最终基线

状态：`in-progress`

目标：删除旧公共入口、旧输出兼容层、旧 extractor/runtime 适配层、旧版本兼容门禁、migration harness/rollback material，并切换到 canonical golden。

分批交付：

- 旧公共入口与 projection：已删除并由 package/export fail-closed contract 锁定；
- 旧 exporter/Markdown compatibility：已从生产 gate 退役；
- 旧 extractor/runtime adapter：`src/sources/execution.ts` 已成为现役边界，旧路径不存在；
- 旧版本 compatibility gate、dual-run diff、migration harness、legacy-new rollback material：已删除；
- legacy fixture/intermediate golden：本轮已迁移九个 token 相关 canonical fixture；其余历史 expected 仍需按新 Profile/golden/capability manifest 分批清理；
- normalize cleanup algorithm evidence：`stripExtraBrElements` 已改为按父元素递归、基于 `childNodes`/`children` 的局部扫描，连续 `<br>` 最多保留两个，`pre/code` 仅折叠 run 不删除 spacer；`tests/contract/strip-extra-br-normalize-stage.test.ts` 锁定无全树 `<br>` 扫描、无旧 `consecutiveBrs` 状态及行为边界；本批通过 12/12 定向 JSDOM contract。
- normalize attribute algorithm evidence：`stripUnwantedAttributes` 已改为 root-first 的显式 `walkElements` 局部递归，保留 SVG early-return、normal/debug 白名单、extractor class 与 `data-defuddle` 语义；`tests/contract/strip-unwanted-attributes-normalize-stage.test.ts` 锁定无全树属性扫描，本批通过 15/15 定向 contract。
- normalize flatten algorithm evidence：`flattenWrapperElements` 的 remaining/final block collection 已改为 deepest-first/postorder 与 document-order/preorder 两个局部递归收集器；`tests/contract/flatten-wrappers-normalize-stage.test.ts` 锁定无全树 block selector 扫描，本批通过 13/13 定向 contract。
- normalize special-link algorithm evidence：`unwrapSpecialLinks` 的 code/javascript/real-href/hash 四段规则已改用每阶段重收集的 `collectDescendantAnchors`，保留 code ancestor、direct-child heading 和 `#` 条件；`tests/contract/unwrap-special-links-normalize-stage.test.ts` 锁定无 root-level anchor selector 扫描，本批通过 13/13 定向 contract。
- normalize obsolete-element algorithm evidence：`removeObsoleteElements` 已删除 root-level `querySelectorAll('object, embed, applet')`，改为只遍历注入 root 后代的 `childNodes` 局部递归；root 自身保留，嵌套 obsolete 元素、相邻媒体与幂等语义均锁定。`tests/contract/remove-obsolete-elements-normalize-stage.test.ts` 12/12 通过；Node/JSDOM 定向 contract 均通过。
- normalize bare-span algorithm evidence：`unwrapBareSpans` 已删除全树 `querySelectorAll('span').reverse()`，改为后序局部递归收集后代 span；root 自身保留，属性 span 跳过，嵌套无属性 span 一次调用展开，`normalize()` 与 debug count 语义保持。`tests/contract/unwrap-bare-spans-normalize-stage.test.ts` 13/13 通过；Node/JSDOM 定向 contract 均通过。
- normalize drop-cap algorithm evidence：`standardizeDropCaps` 已删除全树 `querySelectorAll('span[data-caps="initial"]')`，改为 document/preorder 的 `childNodes` 局部递归；root 自身保留，相邻 `small` 合并、无 `small` 时私有 unwrap、nested/detached guard、`normalize()` 与 debug count 语义保持。`tests/contract/standardize-drop-caps-normalize-stage.test.ts` 14/14 通过；Node/JSDOM 定向 contract 均通过。
- normalize span-conversion algorithm evidence：`convertDataAsSpans` 与 `convertBlockSpans` 已删除各自的 root-level span selector，统一使用模块私有 `collectDescendantSpans` 的 document/preorder `childNodes` 局部递归；root 自身保留，data-as 白名单、block class/style 判定、空文本跳过、children transfer、计数/debug 语义保持。`tests/contract/convert-spans-normalize-stage.test.ts` 17/17 通过；Node/JSDOM 定向 contract 均通过。
- normalize permalink-anchor algorithm evidence：`removePermalinkAnchors` 已删除 heading/anchor root selector 扫描，改为显式 `childNodes` 局部递归，保留 root 内 h1-h6 后代规则、精确 class token 规则、root 外祖先 heading 隔离和最终 `isPermalinkAnchor` 判定。`tests/contract/heading-normalize-stage.test.ts` 14/14 通过；Node/JSDOM 定向 contract 均通过。
- normalize trailing-heading algorithm evidence：`removeTrailingHeadings` 已删除全树 heading selector，改为排除传入 root 自身的 `childNodes` 局部递归，按 document/preorder 收集后逆序执行；bottom-to-top 删除、父级内容判断、提前停止、计数与 debug 语义保持。`tests/contract/trailing-heading-normalize-stage.test.ts` Node/JSDOM 均为 12/12 通过。
- normalize URL resolution evidence：`resolveRelativeUrls` 已将 href/src/srcset/poster 的 root-wide selector 扫描改为 root-scoped `children` 先序遍历，并将 document-wide `<base href>` 查找改为显式 document 先序遍历；root exclusion、base、escaped quote、fragment、srcset comma/descriptors 与 invalid URL 行为保持。新增 `tests/contract/normalize-url-resolution.test.ts`，14/14 通过。
- normalize SVG evidence：`resolveSvgColors`、`applySvgFallbackStyles` 的 SVG root/descendant/style/non-rendered ancestor 扫描已改为显式局部遍历，保留 SVG root exclusion、defs/clipPath/mask/pattern/marker 隔离、Tailwind/CSS variable fallback、style early-return 和 fallback 幂等行为；`tests/contract/resolve-svg-colors-normalize-stage.test.ts` 增至 Node/JSDOM 14/14，静态 contract 锁定无 `querySelector*`/`closest` 回归。
- recover media local-walk evidence：`recoverMediaFamily` 已将 legacy media standardization、candidate snapshot 和 recovered-resource collection 改为显式 `childNodes` 局部遍历；root 排除、candidate 顺序、template/noscript guard、processedCount、资源去重和幂等语义保持。`tests/contract/media-recover-local-walk.test.ts` 与现有 media contracts 合计 8 个文件 / 65 个测试在 Node/JSDOM 均通过。
- recover code local-walk evidence：`recoverCodeFamily` 已将 `code > pre` 修复、候选 snapshot 和语言 marker 收集改为显式 `childNodes` 局部遍历；root 排除、document order、template/processed-code guard、processedCount、语言映射和幂等语义保持。`tests/contract/code-recover-local-walk.test.ts` 与既有 code/recover contracts 定向 Node/JSDOM 均通过。
- recover math local-walk evidence（2026-09-26 更新）：`recoverMathFamily` 的候选 snapshot、LaTeXML equation table 收集、recovered marker 收集已用显式 `childNodes` 局部遍历；protected-container 判断也从 `closest('pre, code, template')` 改为候选自身到祖先链的局部遍历。保留 math root candidate、equation-table root exclusion、document order、pre/code/template guard、display 标记、fragment 替换、processedCount 和幂等语义。新增 fail-closed `tests/contract/math-recover-local-walk.test.ts` 检查 selector/closest 扫描，并覆盖 pre/code 保护与可恢复 sibling；math local-walk、family-switch、handler、evidence 四个 contract 在 Node/JSDOM 各 30/30 通过。独立全量 Node 264 文件 / 2088 测试通过；全量 JSDOM 2078 通过、1 跳过、同一组 9 项既有失败，无本批新增失败。
- recover callout local-walk evidence：`recoverCalloutFamily` 已将候选 snapshot 从全树 selector 扫描替换为显式 `childNodes` 局部遍历，并用 `candidate !== root` 保留跨 DOM 的 root candidate 语义；document order、template/pre/code guard、detached guard、processedCount、handler mutation 和幂等语义保持。新增 `tests/contract/callout-recover-local-walk.test.ts`；callout 定向 contract 与既有 callout contracts 在 Node/JSDOM 均为 16/16，通过独立全量 `npm test` 258 个测试文件 / 2036 个测试。
- callout protected-ancestor contract（2026-09-26）：用模块私有祖先遍历替换 `Element.closest('template, pre, code')`，保留候选自身检查、祖先链保护与 HTML tag 大小写语义；静态 fail-closed 检查排除注释后确认无可执行 `closest`/selector 扫描。新增 callout recover contract 覆盖 template、pre/code 与未保护的可恢复 sibling；`callout-recover-local-walk` + `callout-handler` 在 Node 与 JSDOM 各 14/14 通过，typecheck 与类型/行为/DOM/module-boundary/innerHTML lint 通过。
- recover footnote local-walk evidence：`recoverLatexmlFootnoteMarks` 与 `adoptExternalFootnotes` 已将候选、ref tag 和 heading 收集改为显式 `childNodes` 局部遍历；跨分支 reference/definition 关联仍由 `footnoteRecoverHandler` 保留 root-wide 扫描。detached root、document order、外部脚注筛选、处理计数和幂等语义保持。新增 `tests/contract/footnote-recover-local-walk.test.ts`；相关脚注 contract 共 6 个文件 / 45 个测试，在 Node/JSDOM 均通过，通过独立全量 `npm test` 259 个测试文件 / 2038 个测试。
- recover footnote protected-root evidence（2026-09-26）：`recoverFootnoteFamily` 已将 template containment 从 `root.closest('template')` 换为 self-inclusive `parentElement` 局部遍历，保留 template root 与 template 内 root 均不运行 footnote recovery 的语义。`footnote-recover-local-walk` 新增 template-contained root 行为测试和 fail-closed no-closest 检查；footnote/recover 相关 8 个 contract 在 Node/JSDOM 各 56/56。typecheck、五项静态 lint、release:check、release-drill 与 `git diff --check` 均通过。本批未重跑全量测试。
- recover metadata-block local-walk evidence：`recoverMetadataBlockFamily` 已将首个 h1、兄弟 subtree 内的 `p/time`、以及 `<wbr>` 候选收集改为 root-scoped 局部 DFS；保留 root exclusion、document order、detached root、metadata gate、单个兄弟块删除、静态快照式批量移除和幂等语义。新增 `tests/contract/metadata-block-recover-local-walk.test.ts`；metadata-block/recover-stage 相关 contract 共 3 个文件 / 15 个测试，在 Node/JSDOM 均通过，独立全量 `npm test` 260 个测试文件 / 2043 个测试。
- recover raw-latex local-walk evidence：`wrapRawLatexDelimiters` 已将工作 root 内的 mathFastCheck 从 selector 扫描改为显式先序局部遍历，逐项保留 `math`/`mjx-container`、精确 class token、属性存在和 `script[type^="math/"]` 语义；root 外的 MathJax/KaTeX script document-wide gate 保留为基础设施门禁。跨 DOM tag 大小写修正后，detached root、root exclusion、marker 隔离和 raw LaTeX 输出保持。新增 `tests/contract/raw-latex-recover-local-walk.test.ts`；raw-latex/math 相关 contract 在 Node/JSDOM 均为 3 个文件 / 20 个测试，通过独立全量 `npm test` 261 个测试文件 / 2048 个测试。
- recover media carrier local-walk evidence：`recoveryCarrier` 已删除 `element.querySelector('img')`，改为 root-scoped `childNodes` DFS；root carrier、wrapper subtree 第一个 img、root 外节点隔离由 `tests/contract/media-recover-carrier-local-walk.test.ts` 锁定，Node/JSDOM 17/17 通过。该批次只收口资源 carrier 查询，不改变 media contract。
- recover media protected-ancestor evidence（2026-09-26）：`recoverMediaFamily` 已将 template self-inclusive、noscript strict-ancestor ownership 和 processed-media-parent 三处 `closest` 检查替换为局部 `parentElement` 遍历；标签大小写和属性存在语义保持，`mediaRecoverBaseUrl` 的 document `<base>` 基础设施查询不变。`media-recover-local-walk`、`media-family-switch`、`media-handler`、`media-candidates` 四个 contract 在 Node/JSDOM 各 37/37；typecheck、五项静态 lint、release:check、release-drill（consumer entrypoints 全部通过）及 `git diff --check` 通过。
- normalize image-processing local-walk evidence（2026-09-26）：`processImageElement`、`processImgElement`、`processPictureElement`、`processSourceElement` 的后代 source/img 收集从 selector engine 改为共享 `findByTags` 的 `childNodes` DFS，保留 document order、source 优先级、placeholder/data-src fallback、attribute copy 与 clone/return 语义；新增 `tests/contract/image-processing-local-walk.test.ts` fail-closed contract。Node/JSDOM image-processing、image-normalize-stage、hard-fork-golden 共 22/22；typecheck、五项静态 lint、`release:check` 通过。提交 `pending`，Story C/D 与 P6.1 继续为 `in-progress`。
- filter content-boundary local-walk evidence（2026-09-26）：`findTitleElement`、`linkTextLength`、`isProseBlock` 的标题、链接、保护性祖先及 dialog/script/style/p 后代检查改为 `childNodes` DFS、`parentElement` 祖先遍历和精确 tag/attribute predicate，保留 document order、root exclusion、self-inclusive `closest` 语义、DIV descendant-p 规则；新增 `tests/contract/content-boundary-local-walk.test.ts`，并补 self-dialog 回归。Node/JSDOM 内容边界及相关 filter/dom 回归共 25/25；typecheck、五项静态 lint、`release:check` 通过。提交 `c7faee7`，Story C/D 与 P6.1 继续为 `in-progress`。
- filter selector candidate local-walk evidence（2026-09-26）：`removeBySelector` 的 exact/partial 候选收集、`data-defuddle`/code 保护及 detached `mainContent` 合并改为 `childNodes` DFS、self-or-ancestor parent-chain 和局部 `pre` descendant 检查；保留 `Element.matches` 的现有 selector 定义、document order、dedup、hidden/role、attribute/id、debug matched-pattern 与 removal pass 语义。新增 `tests/contract/selector-filter-local-walk.test.ts` fail-closed contract；Node 定向 30/30，JSDOM 29/30（1 个既有深树 fixture 跳过）；typecheck、五项静态 lint、`release:check` 通过。提交 `8f3c7cf`，全量既有 release-drill golden 2 项失败未因本批新增，Story C/D 与 P6.1 继续为 `in-progress`。
- filter scoring card-grid local-walk evidence（2026-09-26）：`isCardGrid` 的 h2/h3/h4 与 img 收集改为 root-excluding、document-order `childNodes` DFS，保留 3 个 heading、2 个 image、heading word count 与 prose-per-heading 阈值；新增 `tests/contract/scoring-card-grid-local-walk.test.ts` fail-closed contract。Node scoring/find 定向 21/21；JSDOM card-grid contract 通过，复合 scoring 回归仅命中既有 threshold 失败；typecheck、五项静态 lint、`release:check` 通过。提交 `3414edc`，Story C/D 与 P6.1 继续为 `in-progress`。
- filter scoring content-guard local-walk evidence（2026-09-26）：`isLikelyContent` 的 embed-like、首个 heading 与 navigation-heading 后代扫描改为模块级复用的 root-excluding `childNodes` DFS helper，保留 document order、heading/full-text、navigation threshold、link-density 与 card-grid 分支；新增 `tests/contract/scoring-content-guards-local-walk.test.ts` fail-closed contract，并约束 helper 不在每次候选判断中重复创建。Node scoring/find 定向 23/23，JSDOM 局部契约 4/4；typecheck、五项静态 lint、`release:check` 通过。提交 `a76cd9e`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize HTMLBook footnote local-walk evidence（2026-09-26）：`tryDataTypeFootnotes` 的 `p[data-type="footnote"][id]` 定义收集与 leading marker anchor 检查改为 root-excluding `childNodes` DFS，保留 document order、精确 data-type/id 过滤、首个 href fragment marker、clone/trim/add/pending-removal 语义；新增 `tests/contract/data-type-footnotes-local-walk.test.ts`。Node/JSDOM 脚注 normalize/reference/options 定向 31/31；typecheck、五项静态 lint、`release:check` 通过。提交 `560f586`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize class-footnote local-walk evidence（2026-09-26）：`tryClassFootnote` 的 `p.footnote` 收集改为 root-excluding、document-order `childNodes` DFS 与精确 class token 判断，保留单脚注强信号、`parseFootnoteNum`、strip/add/pending-removal 语义；新增 `tests/contract/class-footnotes-local-walk.test.ts`。Node/JSDOM 脚注 normalize/options 定向 13/13；typecheck、五项静态 lint、`release:check` 通过。提交 `0b8e2e7`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize labeled-footnote local-walk evidence（2026-09-26）：`tryLabeledSection` 的 DIV/SECTION/ASIDE 容器与首个 H1-H6 heading 收集改为 root-excluding、document-order `childNodes` DFS，`findHeading` 在容器循环外复用；保留 class/id footnote gate、heading regex、paragraph/list collection、first-match break 与 pending-removal 语义。新增 `tests/contract/labeled-footnotes-local-walk.test.ts`；Node/JSDOM 脚注相关定向 38/38；typecheck、五项静态 lint、`release:check` 通过。提交 `056c4d1`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize section-list footnote local-walk evidence（2026-09-26）：`collectSectionList` 的首个后代 `ol` 收集改为 root-excluding、document-order `childNodes` DFS，保留直属 `li` 过滤、位置编号、id、clone/add 与布尔返回语义；新增 `tests/contract/section-list-footnotes-local-walk.test.ts`。Node/JSDOM 脚注相关定向 40/40；typecheck、五项 lint、`release:check` 通过；提交 `refactor(normalize): 收口脚注列表局部遍历`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize Word footnote local-walk evidence（2026-09-26）：`tryWordExport` 的 Word backref 候选收集、克隆回链定位和 `sup` 祖先判断改为 root-excluding `childNodes` DFS 与有界 `parentElement` 遍历；保留 document order、`_ftnrefN` 解析、`p/div/li` 容器边界、回链移除、`addFootnote` 和 pending-removal 语义。新增 `tests/contract/word-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 42/42；typecheck、五项 lint、`release:check` 通过；提交 `346efe5`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize Google Docs footnote local-walk evidence（2026-09-26）：`tryGoogleDocs` 的 `p#ftntN` 候选和克隆回链收集改为 root-excluding、document-order `childNodes` DFS；保留精确编号过滤/排序、`#ftnt_ref` 回链移除、wrapper 判断、`addFootnote`、pending-removal 与前置 Footnotes heading 删除语义。新增 `tests/contract/google-docs-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 36/36；typecheck、五项 lint、`release:check` 通过；提交 `6e59b6b`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize BR-separated footnote local-walk evidence（2026-09-26）：`tryBrSeparatedFootnotes` 的 fragment anchor、P/DIV block 与 `<br>` 后代收集改为 root-excluding、document-order `childNodes` DFS；保留 linked-fragment 过滤、分段/leading-anchor 处理、backref 清理、add/pending-removal 与前置 HR 语义。新增 `tests/contract/br-separated-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 38/38；typecheck、五项 lint、`release:check` 通过；提交 `0828fbb`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize section-paragraph footnote local-walk evidence（2026-09-26）：`collectSectionParagraphs` 的 numbered `<p>` 收集改为 root-excluding、document-order `childNodes` DFS；保留 `parseFootnoteNum` 过滤、连续 sibling 折叠、add/pending-removal 与返回值语义。新增 `tests/contract/section-paragraph-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 40/40；typecheck、五项 lint、`release:check` 通过；提交 `22e2ac6`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize footnote cross-validation local-walk evidence（2026-09-26）：`crossValidate` 的 `<sup>` 候选与 anchor 后代检查改为 root-excluding、document-order `childNodes` DFS；保留 footnote paragraph 排除、数字解析、编号集合和 `matchedNums >= 2` 语义。新增 `tests/contract/footnote-cross-validate-local-walk.test.ts`；Node/JSDOM 脚注定向集合 42/42；typecheck、五项 lint、`release:check` 通过；提交 `6aa8b9b`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize loose-footnote local-walk evidence（2026-09-26）：`findLooseFootnoteParagraphs` 的全体段落收集改为 root-excluding、document-order `childNodes` DFS；保留 last-paragraph/container 选择、三种 loose-footnote 策略、crossValidate、toRemove 与 heading 语义。新增 `tests/contract/find-loose-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 44/44；typecheck、五项 lint、`release:check` 通过；提交 `3b53805`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize backref-removal local-walk evidence（2026-09-26）：`removeBackrefs` 的后代 anchor 收集改为 root-excluding、document-order `childNodes` DFS 快照；保留 `isBackrefLink` 分类、sup wrapper/裸 anchor 删除及 leading/trailing text trimming 语义。新增 `tests/contract/remove-backrefs-local-walk.test.ts`；Node/JSDOM 脚注定向集合 46/46；typecheck、五项 lint、`release:check` 通过；提交 `69c0621`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize generic footnote matching local-walk evidence（2026-09-26）：`findMatchingFootnoteElements` 的 LI/P/DIV 候选收集改为 root-excluding、document-order `childNodes` DFS；保留 id/fragment 匹配、child-anchor fallback、去重与返回顺序语义。新增 `tests/contract/matching-footnote-elements-local-walk.test.ts`；Node/JSDOM 脚注定向集合 48/48；typecheck、五项 lint、`release:check` 通过；提交 `926e7e2`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize child-anchor-id local-walk evidence（2026-09-26）：`getChildAnchorId` 的首个后代 anchor 收集改为 root-excluding、document-order `childNodes` DFS；保留 id 优先、name fallback、小写化和空字符串语义。新增 `tests/contract/child-anchor-id-local-walk.test.ts`；Node/JSDOM 脚注定向集合 50/50；typecheck、五项 lint、`release:check` 通过；提交 `88ffccb`，Story C/D 与 P6.1 继续为 `in-progress`。
- normalize list-item extraction local-walk evidence（2026-09-26）：`extractListItemIdAndContent` 的 citations/citation-content 后代收集改为 root-excluding、document-order `childNodes` DFS；保留 citation id gate、content fallback、bib/fn/data-counter/cite_note 解析与返回语义。新增 `tests/contract/extract-list-item-local-walk.test.ts`；Node/JSDOM 脚注定向集合 52/52；typecheck、五项 lint、`release:check` 通过；提交 `2d6d151`，Story C/D 与 P6.1 继续为 `in-progress`。
- subscript/superscript：待补 fixture、行为矩阵和 capability report。

验收：静态零可达搜索、contract/golden、typecheck、全量测试、Node/JSDOM、CLI/website integration、package/release smoke 和文档链接检查全部通过。正常候选版本 rollback drill 继续保留，不属于迁移材料。

 - normalize inline-sidenote local-walk evidence（2026-09-26）：`collectInlineSidenotes` 的容器、Org footref、leading sup、footer footdef、standalone sidenote 与嵌套内容收集改为 root-excluding、document-order `childNodes` DFS；保留 Tufte/inline 与 Org Mode 语义、兄弟 input 处理、引用替换、footer 清理、编号和返回集合。新增 `tests/contract/inline-sidenotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 55/55，typecheck、五项 lint、`release:check` 与 `git diff --check` 均通过；提交 `pending`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize sidenotes-column local-walk evidence（2026-09-26）：`collectSidenotesColumn` 的列、sidenote 与 `.sidenote__id` 收集改为 root-scoped `childNodes` preorder 遍历；祖先 fallback 改为最多三层的直属 childNodes 检查，保留 `:scope >`、编号 fallback、内容排除、回链清理、列移除和返回集合语义。新增 `tests/contract/sidenotes-column-local-walk.test.ts`；Node/JSDOM 脚注定向集合 36/36，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `01f5963`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize aside-footnote local-walk evidence（2026-09-26）：`collectAsideFootnotes` 的 `aside > ol[start]` 与列表项收集改为 root-scoped `childNodes` preorder 遍历，保持直属 ol 边界、嵌套 aside 后代语义、列表项顺序、单/多项内容构造、编号和 aside 移除。新增 `tests/contract/aside-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 42/42，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `5e6afa0`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize hidden-aside-footnote local-walk evidence（2026-09-26）：`collectHiddenAsideFootnotes` 的 `span[data-definition]` 引用与 `aside[id]` 定义收集改为 root-scoped `childNodes` DFS，保持文档顺序、属性存在/精确 id 关联、缺失定义跳过、内容转移、引用替换和定义移除。新增 `tests/contract/hidden-aside-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 45/45，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `bb53982`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize footnote-item construction local-walk evidence（2026-09-26）：`createFootnoteItem` 的媒体/换行后代检查与最后段落 backlink 落点改为局部 `childNodes` 遍历，保持空段落过滤、img/br 保留、`p:last-of-type` 语义、backref 过滤及 canonical item 输出。新增 `tests/contract/create-footnote-item-local-walk.test.ts`；Node/JSDOM 脚注定向集合 47/47，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `1a9c23f`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize footnote-list cleanup local-walk evidence（2026-09-26）：新增 `removeFootnoteLists` stage-local 清理器，以 root-excluding `childNodes` DFS 静态快照配合现有 `FOOTNOTE_LIST_SELECTORS` 的 `Element.matches` 定义，替换 `standardizeFootnotes` 尾部 root-wide query；保持 document order、root 自身不删除和匹配容器移除语义。新增 `tests/contract/remove-footnote-lists-local-walk.test.ts`；Node/JSDOM 脚注定向集合 61/61，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `fe11e69`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize generic-id detection local-walk evidence（2026-09-26）：`tryGenericIdDetection` 的候选引用、容器选择和 clone 内 id/name anchor 清理改为 root-scoped `childNodes` DFS，保持 fragment/marker 过滤、best-container tie-break、75% 外部验证、sibling 聚合、内容转移和 pending removal 语义。新增 `tests/contract/generic-id-detection-local-walk.test.ts`；Node/JSDOM 脚注定向集合 63/63，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `11773fd`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize collect-footnotes local-walk evidence（2026-09-26）：`collectFootnotes` 的脚注列表、Wikidot/Hugo/Easy/Texinfo/Substack/通用 list-item 各来源扫描统一改为方法内 root-excluding `childNodes` DFS helper，保留 `FOOTNOTE_LIST_SELECTORS`/`matches` 定义、来源分支顺序、state/addFootnote/pending removal 和内容语义。新增 `tests/contract/collect-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 82/82，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `77baff8`，Story C/D 与 P6.1 继续为 `in-progress`。

- normalize standardize-footnotes local-walk evidence（2026-09-26）：`standardizeFootnotes` 的 inline reference、Arxiv cite、fragment-link、numeric fallback 后代收集改为 root-excluding `childNodes` DFS；`fnref`/`#footnotes` 保护改为 self-inclusive `parentElement` 祖先遍历，保留 document order、`supGroups`、重复引用去重、pending-removal、fragment/numeric fallback、`findOuterFootnoteContainer`、`assignRef` 与 canonical output。新增 `tests/contract/standardize-footnotes-local-walk.test.ts`；脚注相关 26 个 contract 在 Node/JSDOM 各 92/92，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `pending`，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

- normalize element-dispatch local-walk evidence（2026-09-26）：`standardizeElements` 的规则存在性检查与候选收集改为 root-excluding `childNodes` DFS + `Element.matches`，先建立 document-order 快照再执行 transform；保留规则顺序、`:has()` 不支持时跳过规则、root exclusion、`se:` subProfile、`processedCount`、替换顺序和 debug 语义。新增 `tests/contract/standardize-elements-local-walk.test.ts`；elements 相关 6 个 contract 在 Node/JSDOM 各 70/70，typecheck、五项静态 lint、`release:check` 通过；全量 Node 299/300 文件、2186/2188 测试通过（既有 release-drill evidence 漂移），JSDOM 既有 11 项失败集合不变；提交 `pending`，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

## 统一完成门禁

- Story 专属测试必须先于状态变更；主 Agent 独立验收，不接受执行 Agent 自报作为唯一证据。
- 不得修改旧 expected/golden 来掩盖 canonical 漂移；必须新增或更新 canonical manifest 并记录原因。
- 每轮验收成功后采用 `英文类型(英文作用域): 中文句子` 的 Conventional Commit。
- A-D 全部完成、四大 contract/运行时/退役/rebaseline 四项证据齐全后，才可关闭 RFC-6201 与 P6.1。
