# 硬分叉边界、输入输出与文档收口审计（2026-09-26）

> 历史快照：仅记录文件日期当时的状态，不能作为当前实现或下一步工作入口。当前状态见 [现役架构](architecture.zh-CN.md)。

## 后续验收覆盖（2026-09-27）

> 本文正文的全部表格、结论与批次记录均为截至 2026-09-26 的历史快照（含“2026-09-27 收口补充”在内，均为当时批次时点状态）；当前状态由 [RFC-6201 第 0 节“最终收口（2026-09-27）”](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md) 覆盖。

- 2026-09-27 独立验证：提交 `5f2c151` 通过 Story C 最终模块边界 contract；Store A、B、C、D 均 `implemented`。Node 全量 320/320 文件、2269/2269 tests；JSDOM 320/320 文件、2268 passed + 1 skipped（JSDOM 无法构造 12,000 层深树，属测试环境能力边界，非产品回归）；typecheck、五项 lint、release:check、release:drill、git diff --check 全部通过。P6.1、RFC-6101、RFC-6201 及 Story A-D 已同步标记 `implemented`。
- 唯一 active 行为基线：hard-fork manifest/full-manifest（209 fixture × 5 = 1045 entry，845 success / 200 lossy，`failedFixtures=[]`）加 capability/degradation final summary；旧 compatibility gate、migration/dual-run harness、legacy/new rollback 材料均不可达。
- Out-of-scope residual（不阻塞主线）：RFC-4201 resource channel ABI 与 LWN 日期时区偏移属独立 residual/独立 Story；本文正文中相关的 pending 记述仅保留为历史快照。

> 本文件是截至 2026-09-26 的现役规划快照。它取代 2026-09-24 契约收口审计作为当时的状态来源；2026-09-23/24 文件保留为历史记录，不再单独授权新的实现批次。2026-09-27 之后的状态以 RFC-6201 第 0 节为准。
>
> 本轮范围是文档收口和边界复核，不把局部代码迁移扩大解释为父级完成。**截至 2026-09-26** 的执行主线是 P6.1 -> RFC-6101 -> RFC-6201；RFC-6301 只负责治理性文档证据。该主线已于 2026-09-27 由 RFC-6201 最终收口。

## 1. 现役结论

### 2026-09-27 收口补充

- `ports.ts` 与 `src/application/*` 已由 Pi 按 Story C 窄批次逐行审计：运行时代码是 canonical stage adapter、attempt/fallback 基础设施和显式 `CanonicalStageExport` 装配；没有发现可安全迁移的旧编排器职责。剩余 retry/fallback 行为矩阵属于冻结行为，必须等待 Profile/golden 证据，不以删除基础设施方式清理。
- 本轮已独立验收并提交 `ac07c6a`（中性错误/日志契约与 release drill evidence）和 `1808dbd`（删除 6 个零引用迁移期 intermediate golden，并新增退役 fail-closed contract）。
- D-6 能力/降级最终汇总已补齐：`buildCapabilityDegradationFinalSummary` 将五格式 capability registry 与 `tests/golden/hard-fork/full-manifest.json` 的实际 degradation evidence 做确定性、fail-closed 交叉校验；新增 8 项 contract。独立验收为定向 4 文件/40 测试、typecheck、module-boundary lint、build、release:check、release:drill 全部通过。审计同时修正 GFM 与 Obsidian table claim 为 `plain-text`，与当前 renderer 和 manifest 事实一致；未修改 golden/manifest。
- 当前独立验证：Store D 定向 6 文件/36 测试、Node 全量 318/2258、JSDOM 318 文件/2257 通过/1 skip、typecheck、五项 lint、release:check、release:drill、git diff --check 全部通过；Store D 已于 2026-09-27 关闭，剩余阻塞仅属 Story C。
- 知识治理事实面：代码 `changed-and-verified`；运行态 `not-applicable`（无部署面）；文档 `changed-and-verified`；规则 `verified-current`；记忆 `generated-read-only`；工作区当前无未提交改动。

| 对象 | 当前状态 | 结论 |
|---|---|---|
| P6.1 独立硬分叉 | `in-progress` | 公共包面已硬分叉；内部 legacy 编排、算法本体和最终新基线仍未收口 |
| RFC-6101 硬分叉边界 | `in-progress` | Story A-D 的公共边界/删除证据有效，但父级完成还依赖 RFC-6201 |
| RFC-6201 四大契约收口 | `in-progress` | Story A/B 已验收；C 仍有 residual recover/normalize 算法；D 的最终汇总已补齐，但仍需完成材料边界与最终 rebaseline |
| RFC-6301 文档漂移治理 | `implemented`（治理证据） | 只表示索引、状态矩阵、链接和交接快照已同步，不产生运行时代码 |
| RFC-5304 发布治理 | `implemented` | 继续适用于新硬分叉发布和正常 rollback drill |
| P2.4/P5.1 及其兼容 RFC | `superseded` | 旧 facade、旧 Markdown 字节兼容和兼容 gate 不再是产品目标 |
| 其他未废弃旧条目 | `deferred` 或 `merge` | 保留历史设计/局部实现，待 RFC-6201 完成后按新 contract 重新验收，不再独立开线 |

### 1.1 代码与验证事实

- 公共 exports 只有 `.`, `./browser`, `./node`, `./hardfork`；稳定动词为 `read` 和 `exportDocument`。
- 生产路径不再依赖 `Defuddle` facade、`compat`/`full` 入口、旧 extractor base/adapter、migration harness 或 legacy/new rollback material；CLI、website 与 package exports 已统一消费 `src/hard-fork/*`，`useAsync` 也已从 website host/docs 移除。
- 五阶段顺序仍为 `find -> recover -> filter -> normalize -> export`；当前若干阶段仍由 legacy DOM 算法通过新边界接线，不能称为完整新引擎。
- media carrier local-walk 批次已由主 Agent 在 Node/JSDOM 双环境独立验收：4 个相关文件、17 个测试通过，并已提交 `7062477`（代码提交 `16f6c70`）。
- schema.org fallback 执行契约已完全收口（提交 `adde9a9`）：`AttemptSummary.override` 误报冻结空 override 已由 DOM-free `SchemaOrgFallbackOutcome` 修复；本轮进一步删除 session working-document swap/restore，sanitized clone 只通过显式 `Document` 参数传入 retry/sanitize，live document identity 在成功和异常路径均保持不变。`tests/contract/schema-org-fallback-host.test.ts` 与 `tests/contract/rfc-6201-canonical-attempt-policy.test.ts` 在 Node/JSDOM 各 15/15 通过。
- normalize URL resolution family（`src/stages/normalize/urls.ts` 的 href/src/srcset/poster 收集与 `<base href>` 查找）已由 root-scoped 局部遍历替换 selector 扫描并提交 `3ae6a4e`，行为逐项保持，由 `tests/contract/normalize-url-resolution.test.ts`（14/14）锁定。
- normalize SVG family（`src/stages/normalize/svg.ts`）已将 SVG root、descendant、style 和 non-rendered ancestor 扫描改为显式局部遍历，保留 SVG/defs/clipPath/mask/pattern/marker 隔离和 fallback 行为，由 `tests/contract/resolve-svg-colors-normalize-stage.test.ts` Node/JSDOM 14/14 锁定。
- normalize tables family（`src/stages/normalize/tables.ts`）已将 table/cell/media/structure 扫描改为显式 root-scoped 局部遍历，保留 root exclusion、document order、nested-table 隔离、remove-before-unwrap、processedCount 和幂等语义；`standardize-tables-normalize-stage.test.ts` 与 `unwrap-layout-tables-normalize-stage.test.ts` 在 Node/JSDOM 独立验收 25/25。
- normalize heading family（`src/stages/normalize/headings.ts`）已将 heading title、nav descendant、clone descendant 扫描改为显式 root-scoped preorder 局部遍历；root exclusion、document order、title/permalink text subtraction、navigation text fallback 和序列化行为由 heading contracts 锁定，Node/JSDOM 定向集合 59/59。
- normalize special-links family（`src/stages/normalize/links.ts`）已将 hash-link 子树 heading 检查改为 root-excluding 局部遍历；只在 href 为 `#…` 且严格后代含 h1-h6 时解包，由 Node/JSDOM 15/15 contract 锁定。
- 顺序全量回归（2026-09-26）为 Node `304 个测试文件 / 2198 个测试` 全部通过；JSDOM `303 个测试文件通过、2196 个测试通过、1 个跳过、1 个失败`，唯一失败是 table-layout fixture 的跨后端 whitespace 输出漂移；release-drill 单独运行 `6/6`、`release:check`、typecheck 与静态 lint 全部通过。
- 2026-09-26 最新 callout recover 保护祖先局部遍历批次：`callout-recover-local-walk` 与 `callout-handler` 定向测试在 Node/JSDOM 各 14/14 通过；随后 Node 全量 2081/2081 通过。JSDOM 全量 9 项失败仍待独立修复。
- 2026-09-26 隐藏元素 filter 批次：`removeHiddenElements` 已替换全树 `querySelectorAll('*')` 加逐元素后代查询，改为显式栈一次先序收集、逆序 MathML 子树标记和延迟批量删除；隐藏过滤/small-images/find-hidden-content 定向 contract Node 30/30 通过，JSDOM 29 通过并跳过 1 项 JSDOM 自身无法构造的 12,000 层深树 fixture。独立全量 Node 为 264 个测试文件/2085 个测试全通过；全量 JSDOM 为 2075 通过、1 跳过、同一组 9 项既有失败，没有新增失败。全量 release-drill 6/6、typecheck 与五项静态 lint 通过。RFC-6201 Story C 仍为 `in-progress`。
- 2026-09-26 code recover selector 收口：`recoverCodeFamily` 已移除剩余 `closest` 与 `pre.querySelector('code')`，用局部祖先遍历和首个后代 `<code>` 先序遍历替代，并显式保留 strict-parent、detached-root skip 及模板保护语义。定向 code/recover tests Node/JSDOM 16/16；独立全量 Node 264 个测试文件/2087 个测试全通过；JSDOM 全量 2077 通过、1 跳过，仍是既有同一组 9 项失败。release-drill 6/6、typecheck、五项静态 lint、release:check 通过。
- 2026-09-26 math recover protected-container 收口：`recoverMathFamily` 已移除 `closest('pre, code, template')`，用候选自身到祖先链的局部遍历保留 self-inclusive 保护语义；fail-closed contract 同时锁定无 selector/closest 扫描及 pre/code 保护、可恢复 sibling。四个 math contract 在 Node/JSDOM 各 30/30；独立全量 Node 264 个文件/2088 个测试通过；JSDOM 2078 通过、1 跳过、同一组 9 项既有失败。typecheck、五项静态 lint、`release:check` 与 `git diff --check` 通过。Story C 仍为 `in-progress`。
- 2026-09-26 media recover protected-ancestor 收口：template self-inclusive、noscript strict-ancestor ownership、processed-media-parent 三处 `closest` 改为局部 `parentElement` 遍历，document `<base>` infrastructure 查询保留。四个 media contract 在 Node/JSDOM 各 37/37；typecheck、五项静态 lint、release:check 和 release-drill 通过。此批没有重跑全量测试；全量基线仍引用上面的 math 批次结果，RFC-6201 Story C 继续 `in-progress`。
- 2026-09-26 footnote recover template guard 收口：`recoverFootnoteFamily` 的 root self/ancestor template guard 已从 `closest` 改为局部 parent walk，并新增 template-contained root 行为测试。8 个 footnote/recover contract 在 Node/JSDOM 各 56/56；typecheck、五项静态 lint、release:check 和 release-drill 通过。本批未重跑全量测试，Story C 仍为 `in-progress`。
- 2026-09-26 normalize role block/list 局部遍历：`src/stages/normalize/blocks.ts` 三个 transform 改为模块私有 `childNodes` DFS，保留 root exclusion、document order、快照后变更、精确 role/class token 和嵌套列表语义；外层 selector dispatch 未变。六个 block/elements/drop-caps/tables/normalize-pipeline contract 在 Node/JSDOM 各 68/68；typecheck、五项 lint、`release:check` 通过；全量 Node 264/2091 通过。JSDOM 全量为 2081 通过、1 跳过、同一组 9 项既有失败，没有 block 相关失败。Story C/D、RFC-6201 与 P6.1 均仍为 `in-progress`。
- 2026-09-26 normalize picture-rule 局部遍历：`src/stages/normalize/images.ts` 的 `picture` transform 改为模块内 `childNodes` DFS 快照收集后代 `source` 与首个 `img`，保留 document order、嵌套 wrapper、srcset/src 提升、最佳 source 选择和 source 删除语义；`image-normalize-stage` contract Node/JSDOM 各 14/14；typecheck、五项 lint、`release:check` 与 release drill 通过；全量 Node 264/2093 通过。JSDOM 全量为 2083 通过、1 跳过、同一组 9 项既有失败，没有新增失败。Story C/D、RFC-6201 与 P6.1 均仍为 `in-progress`。
- 2026-09-26 normalize image candidate helper 局部遍历：`containsImage`/`findMainImage` 的后代扫描改为共享 `childNodes` DFS/tag-set 筛选，保留 root 自身识别、picture → img → video → source → fallback 优先级、占位图过滤、空 alt 规则和 document order；`findCaption` 与其他 image rules 未改。`image-normalize-stage` contract Node/JSDOM 各 16/16；typecheck、五项 lint、`release:check` 与 release drill 通过；全量 Node 264/2095 通过。JSDOM 全量为 2085 通过、1 跳过、同一组 9 项既有失败，没有新增失败。Story C/D、RFC-6201 与 P6.1 均仍为 `in-progress`。
- 2026-09-26 normalize image caption helper 局部遍历：`findCaption` 的 figcaption、caption class/attribute、alt fallback、sibling caption 与文本节点扫描改为 root-scoped `childNodes` DFS，保留 root exclusion、document order、image self-skip、caption 去重和 fallback 优先级；新增 `image-normalize-stage` fail-closed contract。Node/JSDOM 定向测试各 17/17；typecheck、五项 lint、`release:check` 与 release drill 通过；全量 Node 264/2096 通过，JSDOM 2086 通过、1 跳过、同一组 9 项既有失败，无新增失败。Story C/D、RFC-6201 与 P6.1 均仍为 `in-progress`。
- 2026-09-26 normalize cover-image helper 局部遍历：`removeCoverImage` 的后代图片收集、figure 祖先和 figcaption 后代判断改为 root-scoped `childNodes` 局部遍历，保留 root exclusion、document order、首次匹配、captioned figure 保留和最佳 URL 返回语义；新增 `media-cover-image-local-walk` fail-closed contract。media 定向 contract 在 Node/JSDOM 各 14/14；typecheck、五项 lint、`release:check` 与 release drill 通过。本批未重跑全量 Node/JSDOM，既有 9 项 JSDOM 失败仍为 pending；Story C/D、RFC-6201 与 P6.1 均仍为 `in-progress`。
- `npm run test:jsdom` 当前无失败，仅保留 1 个明确 skip：JSDOM 无法构造 12,000 层深树 fixture；input-preparation 属性大小写、sanitize unsafe-root、scoring threshold、cleanup、whitespace 与 table-layout 相关缺口已在 Node/JSDOM 定向集合中收口，不得通过覆盖旧 expected 掩盖漂移。

 - 2026-09-26 normalize media dedup 局部遍历：`pickBestImage` 的 picture 祖先判断，以及 `deduplicateMediaImages` 的 figure/img/noscript/figure ancestor、相邻 lazy-load 图片和 lightbox sibling anchor 扫描改为 root-scoped `childNodes`/`parentNode` 局部遍历，保留 root exclusion、document order、`:scope > a[href]` 直子语义、figure grouping、noscript/figure 排除、adjacency、lightbox 去重和 resource registry；新增 `media-deduplicate-local-walk` fail-closed contract。Node/JSDOM media 定向集合各 53/53；typecheck、五项 lint、`release:check` 与 release drill 通过。Pi 相关全量范围唯一失败为预先存在的 LWN 日期断言，本批未新增失败；全量 JSDOM 既有 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 均仍为 `in-progress`。

2026-09-26 build-content layout-table 局部遍历：`flattenLayoutTables` 的 table/row/cell 收集改为 `childNodes` DFS 与 `parentElement` ownership 判断，保留 root exclusion、document order、嵌套 data table 隔离、single-column 判定和 replacement 语义；新增 `build-content-layout-table-local-walk` fail-closed contract。Node/JSDOM 三个 layout-table contract 共 28/28；typecheck、五项 lint、`release:check` 与 release drill 通过；提交 `286dc64`。本批未重跑全量 Node/JSDOM，既有 JSDOM 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

2026-09-26 build-content inline-code 局部遍历：`normalizeInlineCodeMarkup` 的 code、pre ancestor 与 styled descendant 扫描改为 `childNodes` DFS 和 `parentElement` 祖先遍历，保留 root exclusion、document order、pre 保护、marker 序列化和 inline code 改写语义；新增 `build-content-inline-code-local-walk` fail-closed contract。Node/JSDOM 与 hard-fork/code 定向集合均 13/13；typecheck、五项 lint、`release:check` 通过；提交 `6f505ae`。本批未重跑全量 Node/JSDOM，既有 JSDOM 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

2026-09-26 build-content Gmail comment 局部遍历：`normalizeGmailCommentContent` 的 `.gmail .comment-content` 收集改为基于 `childNodes`/静态 children 快照的显式 DFS，保留严格 Gmail ancestor、root exclusion、document order、direct-div 分块和 DOM 重建语义；新增 `build-content-gmail-local-walk` fail-closed contract。Node/JSDOM 与 source/golden 定向集合均 13/13；typecheck、五项 lint、`release:check` 通过；提交 `4700d60`。本批未重跑全量 Node/JSDOM，既有 JSDOM 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

2026-09-26 build-content pre-clean 局部遍历：`preClean` 的 wbr/style/script、脚注 backlink、checkbox 和 callout title 收集改为单次 `childNodes` 局部遍历与静态 removal batch，保留 root exclusion、document order、checkbox 大小写语义、callout title evidence 和后续 normalize helper 顺序；新增 `build-content-pre-clean-local-walk` fail-closed contract。Node/JSDOM 与 callout/golden 定向集合均 16/16；typecheck、五项 lint、`release:check` 通过；提交 `00320d8`。本批未重跑全量 Node/JSDOM，既有 JSDOM 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

2026-09-26 build-content footnote 局部遍历：`liftFootnotes` 的 fnref、definition list、definition sup/backlink 收集改为共享 `childNodes` 前序局部遍历，保留 root exclusion、`#footnotes` 直属 ol、直属 li 定义、nested li 内容、label/refMap 和 canonicalize 顺序；新增 `build-content-footnotes-local-walk` fail-closed contract。Node/JSDOM 与 footnote/golden 定向集合均 32/32；typecheck、五项 lint、`release:check` 通过；提交 `fdeb69e`。本批未重跑全量 Node/JSDOM，既有 JSDOM 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。
2026-09-26 normalize image-processing 局部遍历：`processImageElement`、`processImgElement`、`processPictureElement`、`processSourceElement` 的 source/img 后代收集改为 `childNodes` DFS，保留 document order、source 优先级、placeholder/data-src fallback、attribute copy 与 clone/return 语义；新增 `image-processing-local-walk` fail-closed contract。Node/JSDOM image-processing、image-normalize-stage、hard-fork-golden 共 22/22；typecheck、五项 lint、`release:check` 通过。全量回归基线未因本批改写，既有 JSDOM 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。
2026-09-26 filter content-boundary 局部遍历：`findTitleElement`、`linkTextLength`、`isProseBlock` 的标题、链接、保护性祖先及 dialog/script/style/p 后代检查改为 `childNodes` DFS、`parentElement` 祖先遍历和精确 predicate，保留 document order、root exclusion、self-inclusive `closest` 语义与 DIV descendant-p 规则；新增 `content-boundary-local-walk` fail-closed contract，并补 self-dialog 回归。Node/JSDOM 内容边界及相关 filter/dom 回归共 25/25；typecheck、五项 lint、`release:check` 通过；提交 `c7faee7`。全量回归基线未因本批改写，既有 JSDOM 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。
2026-09-26 filter selector 候选局部遍历：`removeBySelector` 的 exact/partial 候选收集、`data-defuddle`/code 保护及 detached `mainContent` 合并改为 `childNodes` DFS、self-or-ancestor parent-chain 和局部 `pre` descendant 检查；保留 `Element.matches` selector 定义、document order、dedup、hidden/role、attribute/id、debug matched-pattern 与 removal pass 语义；新增 `selector-filter-local-walk` fail-closed contract。Node 定向 30/30，JSDOM 29/30（1 个既有深树 fixture 跳过）；typecheck、五项 lint、`release:check` 通过；提交 `8f3c7cf`。全量既有 release-drill golden 2 项失败未因本批新增，JSDOM 既有 9 项 pending 不变，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。
2026-09-26 filter scoring card-grid 局部遍历：`isCardGrid` 的 h2/h3/h4 与 img 收集改为 root-excluding、document-order `childNodes` DFS，保留 heading/image 数量阈值、heading word count 与 prose-per-heading 语义；新增 `scoring-card-grid-local-walk` fail-closed contract。Node scoring/find 定向 21/21；JSDOM card-grid contract 通过，复合 scoring 回归仅命中既有 threshold 失败；typecheck、五项 lint、`release:check` 通过；提交 `3414edc`。JSDOM 既有 9 项 pending、Story C/D、RFC-6201 与 P6.1 状态不变。
2026-09-26 filter scoring content-guard 局部遍历：`isLikelyContent` 的 embed-like、首个 heading 与 navigation-heading 后代扫描改为模块级复用的 root-excluding `childNodes` DFS helper，保留 document order、heading/full-text、navigation threshold、link-density 与 card-grid 分支；新增 `scoring-content-guards-local-walk` fail-closed contract，并约束 helper 不在每次候选判断中重复创建。Node scoring/find 定向 23/23，JSDOM 局部契约 4/4；typecheck、五项 lint、`release:check` 通过；提交 `a76cd9e`。JSDOM 既有 9 项 pending、Story C/D、RFC-6201 与 P6.1 状态不变。
2026-09-26 normalize HTMLBook 脚注局部遍历：`tryDataTypeFootnotes` 的 `p[data-type="footnote"][id]` 定义收集与 leading marker anchor 检查改为 root-excluding `childNodes` DFS，保留 document order、精确 data-type/id 过滤、首个 href fragment marker、clone/trim/add/pending-removal 语义；新增 `data-type-footnotes-local-walk` contract。Node/JSDOM 脚注 normalize/reference/options 定向 31/31；typecheck、五项 lint、`release:check` 通过；提交 `560f586`。JSDOM 既有 9 项 pending、Story C/D、RFC-6201 与 P6.1 状态不变。
2026-09-26 normalize 类脚注局部遍历：`tryClassFootnote` 的 `p.footnote` 收集改为 root-excluding、document-order `childNodes` DFS 与精确 class token 判断，保留单脚注强信号、`parseFootnoteNum`、strip/add/pending-removal 语义；新增 `class-footnotes-local-walk` contract。Node/JSDOM 脚注 normalize/options 定向 13/13；typecheck、五项 lint、`release:check` 通过；提交 `0b8e2e7`。JSDOM 既有 9 项 pending、Story C/D、RFC-6201 与 P6.1 状态不变。
2026-09-26 normalize 标记脚注局部遍历：`tryLabeledSection` 的 DIV/SECTION/ASIDE 容器与首个 H1-H6 heading 收集改为 root-excluding、document-order `childNodes` DFS，`findHeading` 在容器循环外复用；保留 class/id footnote gate、heading regex、paragraph/list collection、first-match break 与 pending-removal 语义；新增 `labeled-footnotes-local-walk` contract。Node/JSDOM 脚注相关定向 38/38；typecheck、五项 lint、`release:check` 通过；提交 `056c4d1`。JSDOM 既有 9 项 pending、Story C/D、RFC-6201 与 P6.1 状态不变。

### 1.2 规划命运归档

本表覆盖 `docs/prd/`、`docs/rfc/` 和 `docs/stories/` 中的全部规划条目。相同命运的连续编号合并列出，具体文件仍以 [PRD 索引](prd/README.zh-CN.md)、[RFC 索引](rfc/README.zh-CN.md) 和 [Story 索引](stories/README.zh-CN.md) 为准；Story pack 未单独声明状态时继承父 RFC，不得从正文里的历史“implemented”段落推断为当前完成。

| 条目 | 当前状态/命运 | 未完成或不再执行的原因 | 处理方式 |
|---|---|---|---|
| P2.1、P2.2、P2.3；RFC-2101 至 RFC-2302；对应 Story pack | `deferred` / `merge` | 原设计的输入、五阶段和 exporter 边界需要以硬分叉四大 contract 重新验收，不能沿用旧兼容验收 | 有效契约并入 RFC-6201；原文仅保留历史设计与证据 |
| P2.4；RFC-2401；`stories-2401-*` 与 `2401-story-a-*`/`2401-story-b-*` | `superseded` | legacy facade、旧 orchestrator 接管和兼容回滚不再是产品目标 | 由 P6.1/RFC-6101 取代；不补旧验收 |
| P3.1、P3.2、P3.3；RFC-3101 至 RFC-3303；对应 Story pack | `deferred` / `merge` | Profile、canonicalizer、diagnostics/provenance 尚未按新闭集 schema 完成最终重基线 | 有效契约并入 RFC-6201 Profile 核心；等待新 golden/validator 证据 |
| P4.1、P4.2；RFC-4101 至 RFC-4203；对应 Story pack | `deferred` / `merge` | SourceDocument、handler ABI 和生命周期已有局部实现，但 session/adapter 仍有历史语义 | 并入 RFC-6201 Source 核心与 Story B；不独立开线 |
| P4.3、P4.4；RFC-4301 至 RFC-4303、RFC-4402 至 RFC-4405；对应 Story pack | `deferred` | 规则编译和家族能力必须等四大 contract 完成后重新定义；原 migration harness 已废弃 | RFC-6201 完成后按能力矩阵重新排期；不恢复双轨 harness |
| RFC-4401、RFC-4406；`stories-4401-*`、`stories-4406-*` | `superseded` | dual-run、migration inventory、platform mode 与 rollback material 属于被删除的兼容机制 | 只保留删除证据；家族行为回到 RFC-6201 Story C/D |
| P5.1；RFC-5102、RFC-5103；`stories-5102-*`、`stories-5103-*` | `superseded` | 旧 Markdown 字节兼容、旧 renderer 和 compatibility gate 与硬分叉边界冲突 | 只保留历史 baseline 证据；新 exporter 以 Profile/golden 为准 |
| RFC-5101；P5.2、P5.3；RFC-5201 至 RFC-5204、RFC-5301 至 RFC-5302；对应 Story pack | `deferred` / `merge` | exporter/API/package 设计仍需以 RFC-6201 的 Profile、Source 和 Public API 闭集重验收 | 并入 RFC-6201 Exporter/Public API 核心；RFC-6201 完成前不单独接受 |
| RFC-5303；`stories-5303-*` | `superseded` | SemVer/Profile/handler backward-compatibility manifest 和 gate 不再属于硬分叉产品 | 由 RFC-6101 的 fail-closed 规则替代；保留历史证据 |
| RFC-5304；`stories-5304-*` | `implemented` / `keep` | 发布治理本身仍是基础设施；不依赖旧兼容输出 | 继续用于新硬分叉 release check、pack smoke 和正常 rollback drill |
| P6.1；RFC-6101；`stories-6101-*` | `in-progress` / `keep` | 公共边界已切换，但内部 legacy 编排、算法本体、最终 golden 和双后端基线仍未闭合 | RFC-6201 是唯一执行 RFC；6101 的 A/B/C 是历史边界证据，D 的内部零 legacy 目标已转交 |
| RFC-6201；`stories-6201-*` | `in-progress` / `keep` | Story B 已完成；Story C/D 仍有 recover/normalize 算法、golden/rebaseline；最新串行 JSDOM 已无失败，仅有 1 个深树 fixture skip | 按 A -> B -> C -> D 执行；B 已验收，继续 C -> D |
| RFC-6301；`stories-6301-*` | `implemented` / `keep`（治理性） | 不产生代码；完成条件只包括状态矩阵、链接和交接快照同步 | 作为文档治理证据，不改变 RFC-6201 的代码状态 |

因此，“未完成”分为三类，不能混写：`deferred/merge` 是等待新 contract 的历史设计，`superseded` 是明确废弃的兼容目标，`in-progress` 是当前执行线仍有可验证缺口；只有 `implemented` 且未被替代的条目才是现役完成项。

## 2. 四大核心 contract

RFC-6201 的四个公共核心是唯一的产品边界；旧 PRD/RFC 的有效设计只能归并到这四类，不再创建平行 contract。

| 核心 | 输入 | 输出 | 可扩展区域 | 基础设施管线 | 当前缺口 |
|---|---|---|---|---|---|
| Public API | HTML 字符串或标准 DOM `Document`、URL、当前闭集 options（`url`、`diagnostics`、`parseHtml`） | `ReadResult` success/lossy/failure；`ExportResult` success/lossy/failure | Node/browser adapter、CLI 适配 | 输入校验、clone/ownership、错误映射、确定性 | 宿主入口统一已完成；公共 API 当前不承诺 `signal`/cancellation |
| Profile | canonical stage export、metadata、content、resources、diagnostics、provenance | `ValidatedDocumentProfile` | Profile behavior、节点类型、资源和引用 | schema validator、版本闭集、sanitization、诊断聚合 | subscript/superscript fixture、behavior matrix、capability report、full-manifest；旧 canonical gate 已退役 |
| Source | `SourceDocument`、selector/source adapter、可选注入 fetch | `SourceDocument` / `SourceExtractorOutput` | platform extractor、selector、API/DOM source adapter、规则包数据 | adapter selection、网络隔离、缓存、超时、fail-closed | async-first / zero-word fallback 已由 `SourceFallbackPolicy` 固定；仅 session 内历史 policy 语义仍需收口 |
| Exporter | 仅 `ValidatedDocumentProfile` 和 exporter options | CommonMark/GFM/Obsidian/HTML/Plain Text | 新格式、能力矩阵、显式 lossy degradation | exporter validation、序列化、能力报告、golden manifest | 209 × 5 full-manifest 已成为活动基线，历史 Markdown expected 待清理 |

四大核心之外的内容均不得成为新的中间真相：DOM 只能停留在 source/stage adapter，Markdown 只能是 exporter 输出，规则包只能引用已发布 handler，诊断/计时/取消属于基础设施而非业务扩展。

## 3. 外部输入、外部输出与内部管线

### 3.1 外部输入

| 输入 | 入口 | 归属 | 约束 |
|---|---|---|---|
| HTML 文本 | `read`、CLI stdin/file/HTTP | Public API -> input adapter | 解析失败返回结构化 failure；不修改调用方 DOM |
| 标准 DOM `Document` | `read`、browser adapter | Public API -> input adapter | clone 后才进入管线；所有权必须显式 |
| URL / base URL | `read` options、`Document.URL`、`<base>` | Source contract | 规范化、相对地址解析、缺失时 fail-closed |
| platform/API source | source adapter、注入 fetch | Source contract | 网络可注入、可测试、可取消；不得由 exporter 读取 |
| rule package / user selector | loader、显式 content selector、用户记忆 | Source/handler/rule adapter | decode -> compile -> link；远程内容是数据，不是代码 |
| runtime options | profile/exporter options、诊断/调试/取消 | Public API / infrastructure | 闭集校验；未知选项不能隐式改变阶段语义 |

### 3.2 外部输出

| 输出 | 消费者 | 归属 | 约束 |
|---|---|---|---|
| `ReadResult` | NPM、CLI、website、调用方 | Public API | 只暴露 canonical result union；宿主必须消费与 package exports 相同的 hard-fork 模块 |
| `ValidatedDocumentProfile` | exporter、下游应用 | Profile | 必须通过 validator；包含 diagnostics/provenance/resource registry |
| 格式文本 | CLI、NPM 调用方、website | Exporter | 由 exporter capability 决定 loss policy，不承诺旧字节相等 |
| diagnostics/provenance | 调试、审计、质量工具 | Infrastructure | 可选投影，不改变正文语义 |
| release/package artifacts | npm/CI/维护者 | Release governance | 只验证新 exports、golden、smoke 和正常 rollback drill |

### 3.3 内部基础设施管线

```text
input adapter / SourceDocument
  -> find（定位边界）
  -> recover（抢救脆弱语义）
  -> filter（删除非内容）
  -> normalize（闭集化为 Profile）
  -> export（Profile -> 目标格式）
```

基础设施横切所有阶段：DOM port/adapter、clone/ownership、handler registry、rule compiler/index、validator、diagnostics/provenance、clock/timing、cancellation、错误映射、缓存和 release smoke。它们不能被某个站点 extractor 或 exporter 私有化。

### 3.4 可增减扩展区域

- Source adapter 和 platform extractor；只能生成 SourceDocument/SourceExtractorOutput。
- Recover handler、normalize behavior、声明式规则包；规则只能引用已注册 handler。
- Profile behavior、resource/reference 类型和 exporter capability；必须同时更新 validator、行为矩阵、golden 和降级说明。
- Exporter 格式；只能消费 ValidatedDocumentProfile，不能回读网页 DOM 或 source/rule。

## 4. 未完成项及原因

| 事项 | 状态 | 原因 | 当前处理 |
|---|---|---|---|
| ExtractionSession retry/fallback policy | implemented | synchronous attempt chain 由 `AttemptPolicy` 固定，source async-first / zero-word fallback 由 `SourceFallbackPolicy` 固定；`adde9a9` 删除 schema.org fallback 的 session document exchange，显式 clone/document contract 与异常路径由 Node/JSDOM 15/15 contract 锁定 | RFC-6201 Story B 已完成 |
| recover family 算法本体 | pending | media/code/math/callout/footnote 的候选与保护性 selector 已局部化；`raw-latex.ts` 的跨 root script 环境门禁是基础设施保留项，其余家族算法仍需逐项对齐新 Profile 行为矩阵 | RFC-6201 Story C，按 bounded context 分批 |
| normalize 其余算法本体 | pending | 许多函数已 stage-owned；URL resolution family（`3ae6a4e`）与 SVG family 已完成算法替换，其余仍是原 legacy 算法 | RFC-6201 Story C，逐项 contract 后替换 |
| legacy fixture/intermediate golden | implemented | `full-manifest.json` 已成为活动基线：209 个 fixture × 5 格式 = 1045 条 entry，零 read/export 失败，845 success / 200 lossy，并有 degradation 汇总；旧 fixture/intermediate 测试、canonical/intermediate 产物、更新脚本和 release pipeline gate 已删除，旧根路径与 gate id 有 fail-closed 证据；历史 Markdown expected 已于提交 `2b4a821` 删除 | RFC-6201 Story D 已完成 |
| subscript/superscript | implemented | 已补独立 `inline-typography` fixture、五种 exporter Profile/golden、manifest entry 和 fail-closed capability contract；Node/JSDOM golden 各 11/11，exporter/capability contract 14/14 | RFC-6201 Story D；并入最终 capability/degradation 汇总 |
| JSDOM table-layout fixture 输出漂移 | implemented-with-skip | 当前串行全量 Node 305/305 文件、2261/2261 测试通过；JSDOM 305/305 文件、2260 通过，唯一 12,000 层深树 fixture 因 JSDOM 构造能力跳过，无失败 | 最终 rebaseline 保留 skip 原因和 backend capability 边界 |
| P2/P3/P4/P5 历史条目 | deferred/merge | 不是缺代码这么简单，而是父级 contract 已被硬分叉重新定义 | 不补旧验收；RFC-6201 完成后按能力重新验收 |
| P2.4/P5.1 兼容目标 | superseded | 与无上游用户的硬分叉产品边界冲突 | 只保留历史证据和替代链接 |

2026-09-26 `find/scoring` 局部遍历收口：`scoreElement` 的段落、图片、表格、单元格、链接和脚注候选扫描改为 root-scoped `childNodes` DFS，表格父级判断改为局部 `parentElement` walk；新增 fail-closed contract。Node/JSDOM find/scoring 定向集合 `25/25`，typecheck 与五项静态 lint 通过，提交 `963e116`。本批不改变 Story C/D 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-26 `find/hidden-content` 局部遍历收口：`findLargestHiddenContentSelector` 的 body 候选扫描改为 root-excluding、document-order `childNodes` DFS + `Element.matches`，保留嵌套候选、math 排除、tie-first 和 30-word gate；新增 fail-closed contract。Node/JSDOM 定向集合 `13/13`，typecheck 与五项静态 lint 通过，提交 `906405f`。本批不改变 Story C/D 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 `find/locate-content` 祖先遍历收口：`[data-defuddle]` 容器扩展从 `closest` 改为 self-inclusive、bounded `parentElement` walk，保留最近祖先、无容器 no-op 和用户 `contentSelector` 查询契约；新增 fail-closed contract。Node/JSDOM 定向测试 `9/9`，typecheck 通过，提交 `4789b0c`。本批不改变 Story C/D 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 `find/schema` 局部遍历收口：`findElementBySchemaText` 的候选元素收集从 `querySelectorAll('*')` 改为 root-excluding、document-order、静态 `childNodes` DFS，保留 phrase、80% threshold、最小匹配和 detached-root 语义；新增 fail-closed/detached contract。Node/JSDOM 定向测试 `14/14`，typecheck 通过，提交 `e8cb278`。本批不改变 Story C/D 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 `filter/small-images` 局部遍历收口：`findSmallImages`/`removeSmallImages` 的 img/svg 候选与移除改为静态 root-scoped DFS，picture 保护改为局部祖先遍历；跨 DOM tagName 大小写修正后，Node/JSDOM 四组 contract 共 `34/34`，typecheck 通过，提交 `9beb40c`、`b0a9343`。本批不改变 Story C/D 或 P6.1 的整体状态，仍为 `in-progress`。

## 5. 完成顺序与终止条件

1. Story B 已完成：session retry/fallback 语义均通过显式 policy 或 document 输入 contract，且不再交换 working document。
2. 继续完成 Story C：把剩余 recover/normalize 算法逐个迁入新 bounded context，并以 Node/JSDOM contract 验收。
3. Story D 已于 2026-09-27 关闭：新 golden、行为矩阵、capability/degradation report 均为唯一 active 基线，旧 runtime/门禁/迁移材料零可达，普通 release rollback drill 保留。
4. 每轮由 Pi 执行生产代码和自测，主 Agent 编写/运行独立测试；验收通过后使用 `英文类型(英文作用域): 中文句子` 提交。

只有同时满足以下条件，P6.1、RFC-6101、RFC-6201 才能标记 `implemented`：

- 四大 contract 只有一份现役定义，旧输入 fail-closed；
- 生产路径只连接新 orchestrator/source/Profile/exporter，legacy runtime 零可达；
- 新 golden、行为矩阵、capability/degradation report 完成，旧兼容基线不再是 gate；
- Node/JSDOM、typecheck、lint、release check/drill、CLI/website/package smoke 和链接审计通过；
- 文档、索引和交接快照都指向本文件，工作区残留已由用户确认后再清场。

在这些条件满足前，不能给出“彻底完成”的日期承诺；可以按上表的 Story B -> C -> D 批次推进并在每轮验收后更新本文件。

## 6. 知识收口事实面

| 事实面 | 状态 | 说明 |
|---|---|---|
| 代码 | `changed-and-verified` | 本轮 SourceFallbackPolicy、host 接线、schema.org fallback 执行契约与 normalize URL resolution 已独立验收；其余 pending 按第 4 节列明 |
| 运行态 | `verified-current` | 本地 package/release drill 只覆盖新 exports；无生产部署面 |
| 文档 | `changed-and-verified` | 本文件作为现役快照，索引和架构文档改指向本文件 |
| 规则 | `verified-current` | `CLAUDE.md` 与工程硬约束保持一致 |
| 记忆 | `not-applicable` | 项目无获准写入的长期 Agent memory |
| 工作区 | `pending` | 不删除历史快照、生成报告或 worktree；保留复核现场等待用户确认 |

## 7. 本轮新增证据

2026-09-26 `normalize` 脚注列表局部遍历已完成：`collectSectionList` 的首个后代 `ol` 收集改为 root-excluding、document-order `childNodes` DFS，直属 `li`、位置编号、id、clone/add 与布尔返回语义保持。新增 `tests/contract/section-list-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 40/40，typecheck、五项静态 lint 与 `release:check` 均通过。该批次不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-26 `normalize` Word 脚注局部遍历已完成：`tryWordExport` 的 Word backref 候选、克隆回链和 `sup` 祖先判断改为 root-excluding `childNodes` DFS 与有界 `parentElement` 遍历，既有 Word 语义保持。新增 `tests/contract/word-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 42/42，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `346efe5`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` Google Docs 脚注局部遍历已完成：`tryGoogleDocs` 的 `p#ftntN` 候选与 `#ftnt_ref` 回链收集改为 root-excluding、document-order `childNodes` DFS，既有编号排序、wrapper、heading 与移除语义保持。新增 `tests/contract/google-docs-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 36/36，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `6e59b6b`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` BR-separated 脚注局部遍历已完成：`tryBrSeparatedFootnotes` 的 fragment anchor、P/DIV block 与 `<br>` 后代收集改为 root-excluding、document-order `childNodes` DFS，既有分段、backref、pending-removal 与 HR 语义保持。新增 `tests/contract/br-separated-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 38/38，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `0828fbb`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` section paragraph 脚注局部遍历已完成：`collectSectionParagraphs` 的 numbered `<p>` 收集改为 root-excluding、document-order `childNodes` DFS，既有编号过滤、连续 sibling 折叠和移除语义保持。新增 `tests/contract/section-paragraph-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 40/40，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `22e2ac6`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` 脚注交叉验证局部遍历已完成：`crossValidate` 的 `<sup>` 候选与 anchor 后代检查改为 root-excluding、document-order `childNodes` DFS，既有 footnote paragraph 排除、编号匹配和阈值语义保持。新增 `tests/contract/footnote-cross-validate-local-walk.test.ts`；Node/JSDOM 脚注定向集合 42/42，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `6aa8b9b`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` loose footnote 局部遍历已完成：`findLooseFootnoteParagraphs` 的全体段落收集改为 root-excluding、document-order `childNodes` DFS，既有三种策略、container 选择、crossValidate 和移除语义保持。新增 `tests/contract/find-loose-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 44/44，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `3b53805`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` backref removal 局部遍历已完成：`removeBackrefs` 的后代 anchor 收集改为 root-excluding、document-order `childNodes` DFS 快照，既有 backref 分类、sup/anchor 删除与文本裁剪语义保持。新增 `tests/contract/remove-backrefs-local-walk.test.ts`；Node/JSDOM 脚注定向集合 46/46，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `69c0621`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` generic footnote matching 局部遍历已完成：`findMatchingFootnoteElements` 的 LI/P/DIV 候选收集改为 root-excluding、document-order `childNodes` DFS，既有 fragment/id、child-anchor、去重和顺序语义保持。新增 `tests/contract/matching-footnote-elements-local-walk.test.ts`；Node/JSDOM 脚注定向集合 48/48，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `926e7e2`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` child-anchor-id 局部遍历已完成：`getChildAnchorId` 的首个后代 anchor 收集改为 root-excluding、document-order `childNodes` DFS，既有 id/name 优先级、小写化和空值语义保持。新增 `tests/contract/child-anchor-id-local-walk.test.ts`；Node/JSDOM 脚注定向集合 50/50，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `88ffccb`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` list-item extraction 局部遍历已完成：`extractListItemIdAndContent` 的 citations/citation-content 后代收集改为 root-excluding、document-order `childNodes` DFS，既有 citation、bib/fn、data-counter 和 cite_note 语义保持。新增 `tests/contract/extract-list-item-local-walk.test.ts`；Node/JSDOM 脚注定向集合 52/52，typecheck、五项静态 lint 与 `release:check` 均通过；提交 `2d6d151`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` sidenotes-column 局部遍历已完成：`collectSidenotesColumn` 的列、sidenote 与 `.sidenote__id` 收集改为 root-scoped `childNodes` preorder 遍历；祖先 fallback 改为最多三层直属 childNodes 检查，保留 `:scope >`、编号 fallback、内容排除、回链清理、列移除和返回集合语义。新增 `tests/contract/sidenotes-column-local-walk.test.ts`；Node/JSDOM 脚注定向集合 36/36，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `01f5963`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` aside footnote 局部遍历已完成：`collectAsideFootnotes` 的 `aside > ol[start]` 与列表项收集改为 root-scoped `childNodes` preorder 遍历，保持直属 ol 边界、嵌套 aside 后代语义、列表项顺序、单/多项内容构造、编号和 aside 移除。新增 `tests/contract/aside-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 42/42，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `5e6afa0`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` hidden aside footnote 局部遍历已完成：`collectHiddenAsideFootnotes` 的 `span[data-definition]` 引用与 `aside[id]` 定义收集改为 root-scoped `childNodes` DFS，保持文档顺序、属性存在/精确 id 关联、缺失定义跳过、内容转移、引用替换和定义移除。新增 `tests/contract/hidden-aside-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 45/45，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `bb53982`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` footnote-item 构造局部遍历已完成：`createFootnoteItem` 的媒体/换行后代检查与最后段落 backlink 落点改为局部 `childNodes` 遍历，保持空段落过滤、img/br 保留、`p:last-of-type` 语义、backref 过滤及 canonical item 输出。新增 `tests/contract/create-footnote-item-local-walk.test.ts`；Node/JSDOM 脚注定向集合 47/47，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `1a9c23f`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` footnote-list 清理局部遍历已完成：新增 `removeFootnoteLists` stage-local 清理器，以 root-excluding `childNodes` DFS 静态快照配合现有 `FOOTNOTE_LIST_SELECTORS` 的 `Element.matches` 定义，替换 `standardizeFootnotes` 尾部 root-wide query；保持 document order、root 自身不删除和匹配容器移除语义。新增 `tests/contract/remove-footnote-lists-local-walk.test.ts`；Node/JSDOM 脚注定向集合 61/61，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `fe11e69`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` generic-id detection 局部遍历已完成：`tryGenericIdDetection` 的候选引用、容器选择和 clone 内 id/name anchor 清理改为 root-scoped `childNodes` DFS，保持 fragment/marker 过滤、best-container tie-break、75% 外部验证、sibling 聚合、内容转移和 pending removal 语义。新增 `tests/contract/generic-id-detection-local-walk.test.ts`；Node/JSDOM 脚注定向集合 63/63，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `11773fd`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` collect-footnotes 局部遍历已完成：`collectFootnotes` 的脚注列表、Wikidot/Hugo/Easy/Texinfo/Substack/通用 list-item 各来源扫描统一改为方法内 root-excluding `childNodes` DFS helper，保留 `FOOTNOTE_LIST_SELECTORS`/`matches` 定义、来源分支顺序、state/addFootnote/pending removal 和内容语义。新增 `tests/contract/collect-footnotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 82/82，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `77baff8`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` inline sidenote 局部遍历已完成：`collectInlineSidenotes` 的 Tufte/inline 容器、Org footref、leading sup、footer footdef、standalone sidenote 与嵌套内容扫描改为 root-excluding、document-order `childNodes` DFS，既有引用替换、兄弟 input、footer 清理、编号和返回集合语义保持。新增 `tests/contract/inline-sidenotes-local-walk.test.ts`；Node/JSDOM 脚注定向集合 55/55，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 均通过；提交 `pending`，Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` standardize-footnotes 局部遍历已完成：`standardizeFootnotes` 的 inline reference、Arxiv cite、fragment-link、numeric fallback 后代收集改为 root-excluding `childNodes` DFS；`fnref`/`#footnotes` 保护改为 self-inclusive `parentElement` 祖先遍历，保持 document order、`supGroups`、重复引用去重、pending-removal、fragment/numeric fallback、`findOuterFootnoteContainer`、`assignRef` 与 canonical output。新增 `tests/contract/standardize-footnotes-local-walk.test.ts`；脚注相关 26 个 contract 在 Node/JSDOM 各 92/92，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 通过；提交 `pending`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` element-dispatch 局部遍历已完成：`standardizeElements` 的规则存在性检查与候选收集改为 root-excluding `childNodes` DFS + `Element.matches`，先建立 document-order 快照再执行 transform；保持规则顺序、`:has()` 不支持时跳过规则、root exclusion、`se:` subProfile、`processedCount`、替换顺序和 debug 语义。新增 `tests/contract/standardize-elements-local-walk.test.ts`；elements 相关 6 个 contract 在 Node/JSDOM 各 70/70，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 通过；全量 Node 299/300 文件、2186/2188 测试通过（既有 release-drill evidence 漂移），JSDOM 既有 11 项失败集合不变；提交 `pending`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` uni-image 局部遍历已完成：`uni-image-full-width` transform 的第一个后代 `img`/`figcaption` 与 `.rich-text p` 收集改为局部 `childNodes` DFS 和 class-token ancestor walk，保持 root exclusion、document order、desktop `data-loading` 优先级、alt fallback、caption length gate、`transferContent` 与 figure 输出。新增 `tests/contract/uni-image-full-width-local-walk.test.ts`；image/media 相关 15 个 contract 在 Node/JSDOM 各 107/107，typecheck、五项 lint、`release:check` 与 `git diff --check` 通过；提交 `pending`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` inline-reference extractor 局部遍历已完成：`INLINE_REF_EXTRACTORS` 的 `sup.footnoteref` 首个 anchor、MediaWiki `sup.reference` 全部 anchor、`sup.footnote-reference` 首个 fragment anchor 改为模块私有 `childNodes` DFS；保持 root exclusion、document order、首个/最后一个匹配语义与 fragment 提取。新增 `tests/contract/inline-reference-extractors-local-walk.test.ts`；脚注相关 27 个 contract 在 Node/JSDOM 各 94/94，typecheck、五项 lint、`release:check` 与 `git diff --check` 通过；提交 `pending`。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` whitespace inline-boundary 已完成：`removeEmptyLines` 的分隔符判断改为相邻子节点的 block/inline 语义，使用 `BLOCK_LEVEL_ELEMENTS` 与 computed display fallback；block 父节点内的 inline children 仍插入空格，block siblings 不插入，保持 tight sub/sup/code、footnote marker 前紧后松、标点抑制和两阶段清理顺序。新增 `tests/contract/whitespace-inline-boundary.test.ts`；whitespace/cleanup 相关 Node/JSDOM `42/42`，typecheck、五项 lint、`release:check` 与 `git diff --check` 通过；该批消除 2 项已知 JSDOM spacing 失败。Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-26 `normalize` cleanup children-snapshot 已完成：`removeEmptyElements` 对每个 owner 的 `children` 建立静态快照后再删除后代，避免 live HTMLCollection 在相邻空 descendant 删除时跳过节点。新增 `tests/contract/cleanup-children-snapshot.test.ts`，cleanup、remove-empty-elements、remove-obsolete-elements、whitespace 与 tight-inline spacing 相关 Node/JSDOM contract 共 56/56；typecheck、五项 lint 与 `release:check` 全部通过。该批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-26 双后端缺口收口：`normalizeAttributeCasing` 仅匹配实际存储的 `srcSet`，`sanitizeStageContent` 对 null unsafe root fail-closed；测试侧改用精确属性名断言并将 scoring fixture 放入合法 table。相关 Node/JSDOM contract 共 42/42，typecheck、五项 lint 全部通过。随后顺序全量 Node `304/2198` 全绿，JSDOM 仅剩 table-layout fixture 的 1 项输出漂移；release-drill evidence 已按正式脚本重写并单独 `6/6` 通过。

2026-09-26 filter selector removal 局部遍历收口：`removeBySelector` 的移除 pass 已将 heading ancestor、footnote descendant/backref、button media promotion 与 inline button unwrap 的 `closest/querySelector*` 查询替换为局部 parent-chain/`childNodes` DFS，保留 selector 定义、document order、mutation timing、diagnostics、footnote 保护和 button 输出语义。新增 selector-filter-local-walk contract；selector/filter/pipeline 相关 Node/JSDOM 共 18/18，typecheck 与边界 lint 通过。该批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态。

2026-09-26 filter scoring candidate/guard 局部遍历收口：`scoreAndRemove` 的 block 候选从 root-wide `querySelectorAll` 改为 root-excluding `childNodes` DFS，`pre`、`data-defuddle`、table-cell ancestor guard 与 footnote 保护改为局部匹配/parent walk；评分公式、阈值和 mutation 前快照保持。新增 scoring-content-guards-local-walk contract；scoring/filter/pipeline/debug 相关 Node/JSDOM 共 22/22，typecheck 与静态 lint 通过。该批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态。

2026-09-26 filter content-pattern eyebrow/hero-header 局部遍历收口：`removeEyebrowLabel` 的首个 h1/h2 与禁止后代检查、`removeHeroHeader` 的 time/heading/metadata 收集改为 root-excluding `children` DFS，保留 h1 优先、document order、metadata Set 去重、content-boundary gate、prose word gate 与 diagnostics。新增 content-pattern-filter-stage fail-closed contract；content-pattern/pipeline Node/JSDOM 共 14/14。该批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态。

2026-09-26 filter breadcrumb navigation 局部遍历收口：`isBreadcrumbList` 的 li/link/forbidden-content 检查与 `removeByContentPattern` 的 first-list 选择改为复用 stage-local root-excluding DFS，保留 document order、数量边界、internal href/浅路径判定、短文本 gate、wrapper walk-up 与 diagnostics；content-pattern/pipeline Node/JSDOM 共 16/16。该批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态。

2026-09-26 filter promotional-banner 局部遍历收口：`removeByContentPattern` 的首个 h1、pre-heading `a[href]` 收集及 div/media 后代 guard 改为 stage-local DFS/精确 tag predicate，保留 `isNodeBefore`、word/punctuation gate、document order、移除与 diagnostics；content-pattern/pipeline Node/JSDOM 共 18/18。该批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态。

2026-09-27 filter audio/ToC 局部遍历收口：`removeByContentPattern` 的 audio/video widget、`source` 后代、顶部 `ul/ol`、footnotes ancestor、anchor 和 content-element 检查改为 root-scoped `childNodes` DFS 与有界 `parentElement` walk，保留 media source gate、ToC 位置/链接阈值、footnotes 排除和 `CONTENT_ELEMENT_SELECTOR` 语义。Node/JSDOM 定向 contract 各 `19/19`；typecheck、五项静态 lint、`release:check` 与 `git diff --check` 通过，提交 `ae1e896`。本批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 filter metadata 局部遍历收口：`removeByContentPattern` 的 metadata 单遍候选循环改为 root-scoped `childNodes` DFS；`pre/code` 保护改为 bounded `parentElement` walk，短 prose/heading、图片、链接和 block-child 检查改为局部谓词与后代遍历，保留 root exclusion、document order、日期/read-time/category/byline gate 和 diagnostics。Node/JSDOM 定向 content-pattern/filter/boundary 各 `26/26`，fixtures/intermediate golden `211/211`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `feec120`。本批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 filter boundary-time 局部遍历收口：standalone time/date 子块的候选收集从 `querySelectorAll('time')` 改为 root-scoped `collectDescendantElements(mainContent, isTimeElement)`，保留 time 自身、inline/p wrapper 上溯、边界位置与 word gate、document order 和 diagnostics。Node/JSDOM content-pattern/filter-pipeline 各 `31/31`，fixtures/intermediate golden `242/242`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `25d185e`。全量 Node `304/305` 文件、`2234/2236` 测试仅有既有 release-drill tarball evidence 漂移。本批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 filter metadata-list 局部遍历收口：blog metadata list 子块的 `ul/ol/dl` 候选、`#footnotes` ancestor 和直属 `li/dd` 收集改为 root-scoped `childNodes`/`parentElement` 遍历，保留 list 类型、数量/边界位置、heading/colon 排除、短项/标点 gate、嵌套 wrapper document order 和 diagnostics。Node/JSDOM content-pattern/filter-pipeline 各 `38/38`，fixtures/intermediate golden `249/249`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `84ddb8e`。全量 Node 的既有 release-drill tarball evidence 漂移不变。本批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 filter breadcrumb 局部遍历收口：section breadcrumb/back-navigation 子块的 `div/span/p/a[href]` 候选、首个 heading、block 后代、bare-anchor paragraph ancestor 与嵌套 link 查询改为 stage-local root-scoped `childNodes`/`parentElement` 遍历，保留 URL/path、parent-index、first-heading order、root exclusion、prose-link 保护和 diagnostics 语义。Node/JSDOM content-pattern/filter-pipeline 各 `43/43`，fixtures/intermediate golden `254/254`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `8211905`。本批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 filter trailing-external-link 局部遍历收口：trailing external link list 子块的 heading/list/item-link 收集和 trailing sibling/ancestor 检查改为 root-scoped `childNodes`/`parentElement` 遍历，保留 `pageHost`/URL 基础设施、heading-next-sibling、LI 数量、external-host、link-text ratio、last-meaningful-block 和 diagnostics 语义。Node/JSDOM content-pattern/filter-pipeline 各 `46/46`，fixtures/intermediate golden `257/257`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `7f4486d`，随后以 `4f93570` 修复 helper 的 TS7022 类型推断。本批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 filter related-posts 局部遍历收口：trailing related-posts 子块的 paragraph 内 link 收集改为 root-scoped `collectDescendantElements(p, isLinkWithHref)`，保留 last direct-child、HR/BR boundary、SECTION/DIV/ASIDE 分类、link-density、标点过滤和 diagnostics 语义。Node/JSDOM content-pattern/filter-pipeline 各 `51/51`，fixtures/intermediate golden `262/262`，typecheck、五项静态 lint 与 `release:check` 全部通过；提交 `9da0a70`。本批不改变 Story C/D、RFC-6201 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 filter trailing-thin-section local-walk evidence：尾部瘦节子块的 SVG 后代收集、标题后代和内容元素判断改为 stage-local `childNodes` predicate，提交 `5d81e17`；独立 Node/JSDOM 定向 contract 各 `56/56`，fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check` 与 `git diff --check` 通过。

2026-09-27 filter trailing-thin-section cross-DOM correction：`isSvgElement` 改用 `localName.toLowerCase() === 'svg'`，提交 `a4e327a`；独立串行全量 Node `305/305` 文件、`2261/2261` 测试通过，JSDOM `305/305` 文件、`2260` 通过、1 个 12,000 层深树 fixture 跳过、无失败；release drill、typecheck、五项静态 lint 与 `release:check` 全部通过。Story C/D 与 P6.1 仍为 `in-progress`。

2026-09-27 filter newsletter-signup sections 局部遍历收口：newsletter signup sections 的候选从 root-wide selector 改为 root-scoped `childNodes` DFS，`pre/code` 保护改为 bounded `parentElement` walk；保留 60 词 gate、parent walk-up、root 边界、diagnostics 和删除时机。主 Agent 独立验收 Node/JSDOM contract 各 `67/67`、fixtures/intermediate golden 各 `211/211`；typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过，提交 `5bcd04a`。该批只推进 Story C，不改变 RFC-6201、P6.1 或 Story D 的 `in-progress` 状态。

2026-09-27 filter newsletter-signup lists 局部遍历收口：newsletter signup lists 的 `ul` 候选从 root-wide selector 改为 root-scoped `childNodes` DFS，保留 30 词 gate、root exclusion、diagnostics、删除时机和 `break` 语义。主 Agent 独立验收 Node/JSDOM contract 各 `72/72`、fixtures/intermediate golden 各 `211/211`；typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过，提交 `a057900`。该批只推进 Story C，不改变 RFC-6201、P6.1 或 Story D 的 `in-progress` 状态。

2026-09-27 filter author/contact 局部遍历收口：author/contact 子块的候选、label descendants 和 mailto contact 检查改为 root-scoped `childNodes` DFS 与局部谓词，保留位置/词数/label/contact gate、walk-up、diagnostics 和删除时机。Pi run 因重复 bash 自测循环取消；主 Agent 独立验收 Node/JSDOM contract 各 `78/78`、fixtures/intermediate golden 各 `211/211`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过，提交 `a3270c7`。该批只推进 Story C，不改变 RFC-6201、P6.1 或 Story D 的 `in-progress` 状态。

2026-09-27 filter author/share widget 局部遍历收口：author/share 子块的候选和排除图片头像后的内容元素检查改为 root-scoped `childNodes` DFS 与局部谓词，保留 SHARE_AUTHOR_LABEL、15 词 parent walk-up、content protection、diagnostics 和删除时机。主 Agent 独立验收 Node/JSDOM contract 各 `84/84`、fixtures/intermediate golden 各 `211/211`；typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过，提交 `8f41efc`。该批只推进 Story C，不改变 RFC-6201、P6.1 或 Story D 的 `in-progress` 状态。

2026-09-27 filter boilerplate/trailing-non-content 局部遍历收口：`removeByContentPattern` 的该子块将候选收集从 root-wide selector 改为 root-scoped `childNodes` DFS，并将 `pre/code` 保护改为 bounded `parentElement` walk，保留原 regex、root exclusion、target-position gate、trailing cascade、diagnostics 与 removal timing。主 Agent 独立验收 Node/JSDOM 定向 contract 各 `61/61`、fixtures/intermediate golden 各 `211/211`；typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 全部通过，提交 `ccac04b`。该批只推进 Story C，不改变 RFC-6201、P6.1 或 Story D 的 `in-progress` 状态。

2026-09-27 filter social-engagement-counter 局部遍历收口：计数器候选从 `mainContent.querySelectorAll('a, p, div, span')` 改为 root-scoped `childNodes` DFS，保留 `SOCIAL_COUNTER_PATTERN`、href anchor 排除、200 字符 near-end gate、`walkUpToWrapper`、diagnostics 和 removal timing。新增 fail-closed 与 5 个行为 contract；主 Agent 独立验收 Node/JSDOM `89/89`，fixtures/intermediate golden `226/226`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 均通过；提交 `1781d8a`。该批只推进 Story C，RFC-6201、P6.1 与 Story D 仍为 `in-progress`。

2026-09-27 filter trailing-tag/category link block 局部遍历收口：候选 div、content-element shield 和 `a[href]` link collection 改为 root-scoped `childNodes` DFS，保留 1–10 词、标点、近末尾 300 字符、0.8 link-density、root exclusion、diagnostics 和 removal timing。新增 fail-closed 与 8 个行为 contract；主 Agent 独立验收 Node/JSDOM `98/98`，fixtures/intermediate golden `213/213`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 均通过；提交 `334adc1`。该批只推进 Story C，RFC-6201、P6.1 与 Story D 仍为 `in-progress`。

2026-09-27 filter related-heading/orphan-intro/card-grid 局部遍历收口：related heading、orphan intro 和无 heading card-grid 子块的候选、图片/标题/链接后代检查改为 stage-local `childNodes` DFS 与精确 tag predicate，保留 CTA/related regex、500 字符位置门、`hasFollowingProse`、card ratio、fallback、root exclusion、document order、diagnostics 和 removal timing。新增 fail-closed 与 8 个行为 contract；主 Agent 独立验收 Node/JSDOM `107/107`，fixtures/intermediate golden `213/213`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 均通过；提交 `faa852c`。该批只推进 Story C，RFC-6201、P6.1 与 Story D 仍为 `in-progress`。

2026-09-27 filter content-pattern 共享 helper 局部遍历收口：`isOrContainsHeading`、`isNewsletterElement`、`hasFollowingProse`、`precedingProseWords` 和 `removeThinPrecedingSection` 的后代 selector 扫描改为 stage-local `childNodes` DFS/tag predicate，保留 heading/content 语义、newsletter gate、嵌套 prose 计数、root exclusion、document order、heading guard 和 removal timing。新增剥除注释后的 fail-closed 静态契约及 helper 行为回归；主 Agent 独立验收 Node/JSDOM `112/112`，fixtures/intermediate golden `213/213`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 均通过；提交 `54d5af4`。该批只推进 Story C，RFC-6201、P6.1 与 Story D 仍为 `in-progress`。

2026-09-27 normalize flatten callout ancestor 局部遍历收口：`shouldPreserveElement` 的 `data-callout` 自身/祖先检查从 `closest` 改为以 flatten root 为界的 self-inclusive `parentElement` walk，明确 above-root callout 不影响当前 stage，保留空属性、detached root、nested wrapper 与 preserve 语义。新增 fail-closed 与 8 个行为 contract；主 Agent 独立验收 Node/JSDOM `31/31`，fixtures/intermediate golden `213/213`，typecheck、五项静态 lint、`release:check`、release drill 与 `git diff --check` 均通过；提交 `cc40b42`。该批只推进 Story C，RFC-6201、P6.1 与 Story D 仍为 `in-progress`。

2026-09-27 normalize element-dispatch canonical rename：`standardizeElements` 统一改为 `normalizeElements`，并清除生产 `src` 中的旧名及其旧归属说明；规则算法和 pipeline 顺序保持不变。Node/JSDOM 相关 contract 各 `64/64`，typecheck、五项静态 lint、`release:check`、旧名 fail-closed 扫描与 `git diff --check` 通过，提交 `3387ca0`。该批只完成命名/边界收口，不改变 recover/normalize residual algorithm、Story C/D 或 P6.1 的整体状态，仍为 `in-progress`。

2026-09-27 normalize element-dispatch contract hardening：删除 `fastCheck`/`hasMatchingDescendant` 死路径和未消费的 `element` 规则元数据，将 `StandardizationRule.transform` 收紧为必填，并新增 fail-closed 与声明顺序行为契约；候选收集、规则顺序、`:has()` selector-error skip 和 snapshot 语义保持不变。主 Agent 独立验收 Node/JSDOM 定向 contract 各 `17/17`，hard-fork/intermediate golden `3/3`，typecheck、五项静态 lint、`release:check`、release drill `6/6` 和 `git diff --check` 全部通过；提交 `cda29fe`。本批未修改 golden 期望，Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 source contract async-switch retirement：审计确认 `SourceExtractor`、registry provider 和 stage discriminated union 属于 canonical Source 基础设施，不删除；将仍跨 application→source 边界传播的旧 `ExtractionOptions.useAsync` 改为内部显式 `disableAsyncSources`，保留同步/异步能力但移除 legacy 三态名称。新增 `src/` 零出现 fail-closed contract，更新 13 个内部测试调用方；主 Agent 独立验收 Node/JSDOM 受影响测试各 `66/66`，source fallback/golden `14/14`，typecheck、五项静态 lint、`release:check`、release drill 和 `git diff --check` 全部通过；提交 `f0d85b6`。公共旧字段拒绝测试仍保留为负例，Story C/D、RFC-6201 与 P6.1 仍为 `in-progress`。

2026-09-27 normalize layout-table unwrap contract closeout：确认 `unwrapLayoutTables` 已使用 strict-descendant snapshot、structure-hint exclusion、直属 structural-cell 判定和单 block replacement 的 stage-native 实现；删除“migrated verbatim / algorithm unchanged / left for later”历史标注，新增无 selector/旧 dispatch 依赖的 fail-closed contract 与嵌套 mutation-snapshot 行为回归。主 Agent 独立验收 Node/JSDOM 两个 tables contract 各 `27/27`，typecheck、五项静态 lint、`release:check`、release drill 和 `git diff --check` 全部通过；提交 `a6d8102`。`standardizeTables` 主 family 仍单独保留为 residual，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

2026-09-27 normalize table-standardization contract closeout：确认 `standardizeTables` 的 remove-empty/unwrap-single-column 两步顺序、candidate snapshot、nested-table isolation、direct-cell 判定、processed-count/debug 语义均已由 canonical local-walk 实现承载；删除 legacy/migrated 归属说明，新增无旧 dispatch 依赖、嵌套空表快照和 nested direct-cell 行为契约。主 Agent 独立验收 tables/elements/unwrap/pipeline contract Node/JSDOM 各 `53/53`，typecheck、五项静态 lint、`release:check`、release drill 和 `git diff --check` 全部通过；提交 `dbf925c`。本批未修改 golden，footnotes 仍是独立 residual，Story C/D、RFC-6201 与 P6.1 继续为 `in-progress`。

2026-09-27 normalize footnotes contract closeout：审计确认 `standardizeFootnotes` 已是 stage-native canonical pass，定义/引用收集、canonical `fnref`/`fn` 重写、消费源移除和 root-scoped local walk 由契约锁定；新增无 legacy import/selector-engine fail-closed 与重复引用、跨源合并、定义摘除行为契约。Node 定向 footnotes contract 10 文件/23 测试全过，主 Agent 独立重跑 local-walk contract `4/4`、typecheck、`git diff --check`；执行 Agent 报告全量 Node `2188/2191`、release-drill `6/6` 及五项 lint 全绿。当时边界明确为单次 normalize 调用，重复调用幂等性在该批时仍是未决 residual、不得依赖（后已于提交 `b5083a0` 收口，见下文）；LWN extractor 的 published 日期偏移另立 Story。未修改 golden 期望，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。

2026-09-27 normalize obsolete-elements contract closeout：确认 `removeObsoleteElements` 已是无 import、root-scoped、显式 child recursion 的 canonical stage-native pass；删除迁移/旧归属说明，新增大小写不敏感匹配与文本/注释节点跳过契约，root 自身保护和 fallback 子树移除语义保持不变。主 Agent 独立验收 Node/JSDOM 各 `14/14`，全量 Node `314/2193`、JSDOM `314/2192` + 1 个深树 skip，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `3ba362b`。未修改 golden，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。

2026-09-27 normalize headings contract closeout：确认 `standardizeHeadingTitles`、`removePermalinkAnchors`、`removeTrailingHeadings` 与 heading rules 已使用 root-scoped childNodes preorder walk，无旧 runtime/dispatch/selector-engine 依赖；删除 7 处迁移/legacy/unchanged/待后续说明，新增 H1 降级后标题再读取与空 metadata title 守卫契约。主 Agent 独立验收 Node/JSDOM 标题 contract 与 serialization 共 `30/30`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `7975fad`。permalink class 子串匹配及 script/style 文本导致标题保守保留仍是既定语义风险，未修改 golden，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。

2026-09-27 normalize spans contract closeout：确认 `convertDataAsSpans`、`convertBlockSpans`、`standardizeDropCaps`、`unwrapBareSpans` 已是仅依赖 `../../utils` 的 canonical stage-native local-walk 实现；删除迁移/旧 debug/等价 legacy 说明，新增 import surface 与 selector/dispatch/dom-adapter 零依赖 fail-closed contract。主 Agent 独立验收 3 个 spans contract 在 Node/JSDOM 各 `45/45`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `d7fe863`。Tailwind block-style 正则近似匹配及 `standardizeDropCaps` 稳定命名保留为既定语义，未修改 golden，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。

2026-09-27 normalize URL contract closeout：确认 `resolveRelativeUrls` 的 href/src/srcset/poster、fragment、`<base>` 和 invalid-base fallback 均由 stage-owned 纯函数与显式 subtree/document walk 承载，无 selector/session/orchestrator 依赖；清除迁移与 historical selector 说明，新增 invalid base 回退及绝对/空属性 no-op 契约。主 Agent 独立验收 URL+pipeline Node/JSDOM 各 `26/26`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `1901cdb`。未修改 golden，其他文件中的 historical 措辞留待其所属 family，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。

2026-09-27 normalize flatten contract closeout：确认 `flattenWrapperElements` 的 top-level/deepest-first/final-cleanup 三 pass、root-bounded callout protection 与嵌套 block 语义均已由显式 local recursion 承载；删除迁移/算法未变/待后续说明，新增无 selector/runtime/dispatch/engine 依赖 fail-closed contract。主 Agent 独立验收 flatten + callout Node/JSDOM 各 `15/15`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `3ead099`。Case 6 的 nesting-depth 越 root 统计仍为既定行为，未修改 golden；LWN extractor 日期失败另列 residual，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。

2026-09-27 normalize whitespace contract closeout：确认 `normalizeSpaces`/`removeEmptyLines` 已是仅依赖 constants 与 DOM-safe utils 的 canonical stage-native passes，保留 inline/block spacing、footnote marker、tight inline、pre/code/SVG skip 和跨 DOM fallback 语义；删除迁移/unchanged 说明，新增 import fail-closed、block adjacency 与 inline sibling spacing 契约。主 Agent 独立验收 whitespace + pipeline Node/JSDOM 各 `34/34`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `ac7f5e7`。未修改 golden，LWN 时区失败仍属其他 family residual，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。
2026-09-27 recover code contract closeout：确认 `recoverCodeFamily` 已是 canonical stage-native local-walk pass；`code > pre` 修复、template/protected ancestor、detached-root guard、首个后代 code 选择和既有 `data-lang`/class 保留语义由 fail-closed contract 锁定。主 Agent 独立验收 Node/JSDOM code-recover、family-switch、recover-pipeline 共 `20/20`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `838d092`。未修改 golden，handler 层 legacy 叙事与其余 recover family 另列 residual。

2026-09-27 recover footnote contract closeout：确认 `recoverFootnoteFamily` 与 `adoptExternalFootnotes` 已是 canonical stage-native pass；去除 RFC-440x/迁移叙事，补齐 module import-surface、跨文档 root 与 null-root fail-closed contract，保留 LaTeXML 清理、template guard、外部 footnote 过滤和单次 root-wide scan 语义。主 Agent 独立验收 Node/JSDOM 定向集合各 `22/22`，typecheck、五项 lint 和 `git diff --check` 全部通过；提交 `1d4e218`。重复调用幂等性在该批时仍属 residual（后已于提交 `b5083a0` 收口，见下文），`recover/pipeline.ts` 及其他同族迁移叙事仍是 residual，未修改 golden，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。
2026-09-27 recover raw-LaTeX contract closeout：确认 raw LaTeX 包装已是 canonical stage-native local walk；修复 JSDOM SVG/MathML `tagName` 大小写导致的保护失效，并显式保护 template 子树，收敛 script gate 到 `localName`。新增 mixed-case MathML、protected-container/template 和 import/selector 边界契约；主 Agent 独立验收 Node/JSDOM 定向 raw-latex `10/10`、math family 各 `40/40`，hard-fork full-manifest 各 `3/3`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `1aaac5f`。未修改 golden，release-drill evidence 漂移与 LWN 日期偏移仍为预存 residual，Story C/D、RFC-6201 与 P6.1 继续 `in-progress`。
2026-09-27 recover pipeline contract closeout：确认完整 recover pipeline 的 profileStep/changes 顺序、media base URL/resource bridge、null-root port ownership 与 normalize-footnote interleave 均为显式 stage contract；清除 RFC-440x、ported/moved verbatim/legacy migration 叙事，新增仅允许 sibling/recover、canonical-input、normalize-footnotes、profile-resource 的 import allowlist contract。主 Agent 独立验收 Node/JSDOM 定向集合各 `35/35`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `9a16998`。normalize footnotes 跨阶段 ownership、media/handler 同族 residual 及 Profile/golden rebaseline 仍未完成，父级状态保持 `in-progress`。
2026-09-27 recover media stage contract closeout：确认 media recover stage 已是 canonical stage-native；保留 noscript/picture lazy recovery、URL/base fail-closed、template/noscript/protected ancestor、resourceInputs bridge 与 root/document-order 语义，清除 RFC-4404/legacy migration 叙事。主 Agent 独立验收 Node/JSDOM media 定向 11 文件各 `77/77`，typecheck、五项 lint、`release:check`、release-drill 和 `git diff --check` 全部通过；提交 `41d9354`。media handler 内的 legacy parity 仍是后续 handler 批次，未修改 golden，Story C/D、RFC-6201 与 P6.1 保持 `in-progress`。

2026-09-27 media evidence contract closeout：`src/handlers/media/evidence-contracts.ts` 与 `evidence-reader.ts` 已清除 RFC-4404 Story A/B/C 迁移叙事，明确为 RFC-6201 canonical DOM-only evidence、source priority、provenance 与 downstream registry ownership；注入的 URL resolver 通过 `safeResolve` fail-closed，抛错时只产生 `relative-unresolved`，不向 reader 传播。新增公共边界与 host-global/import surface 契约，未修改 golden/expected。主 Agent 独立验收 Node/JSDOM 11 个 contract 文件各 `81/81`，typecheck、五项静态 lint、`release:check`、`release:drill` 和 `git diff --check` 全部通过；代码提交 `fff020a`。RFC-4201 resource channel 仍是开放问题；Story C/D、RFC-6201 与 P6.1 继续保持 `in-progress`。

2026-09-27 callout contract closeout：`src/handlers/callouts/evidence-contracts.ts`、`evidence-reader.ts` 与 `recover-handler.ts` 已清除 RFC-4405 Story C、legacy parity 与迁移叙事，改以 RFC-6201 canonical callout evidence/recover contract 描述；`verbatim` 保护原因、标准化形状、title priority 与幂等行为均保留。新增 callout host-global/DOM-library import 与公共入口零泄漏 fail-closed 契约，未修改 golden/expected。主 Agent 独立验收 Node/JSDOM 4 个 contract 文件各 `27/27`，typecheck、五项静态 lint、`release:check`、`release:drill` 和 `git diff --check` 全部通过；代码提交 `bb1bc1b`。RFC-6201、P6.1、Story C/D 继续 `in-progress`。

2026-09-27 math contract closeout：`src/handlers/math/evidence-contracts.ts`、`evidence-reader.ts` 与 `recover-handler.ts` 已清除 RFC-4402 Story A/B、migration reader 和 “until Story C” 叙事，改以 RFC-6201 canonical math evidence/recover contract 描述；`sourceKind: 'failed'`、`verbatim` 保护、candidate/dedupe 及算法行为均未变。相关测试标题同步 canonical 化，未修改 golden/expected。主 Agent 独立验收 Node/JSDOM 5 个 math contract 文件各 `35/35`，typecheck、五项静态 lint、`release:check`、`release:drill` 和 `git diff --check` 全部通过；代码提交 `3727873`。RFC-6201、P6.1、Story C/D 继续 `in-progress`。

2026-09-27 footnote contract closeout：reference/definition evidence contracts、readers 与 `footnote.recover` handler 已清除 RFC-4405 Story A/B、family switch 和 legacy orchestration 叙事，改以 RFC-6201 canonical footnote evidence/definition/recover contract 描述；`verbatim`、`definition-root`、ref/definition/dangling/duplicate 状态及链接排序行为均保留。新增 handler host-global/DOM-library/import/public-boundary fail-closed 契约，未修改 golden/expected。主 Agent 独立验收 24 个相关 contract 文件、Node/JSDOM 各 `94/94`，typecheck、五项静态 lint、`release:check`、`release:drill` 和 `git diff --check` 全部通过；代码提交 `559e331`。RFC-6201、P6.1、Story C/D 继续 `in-progress`。

2026-09-27 code contract closeout：`src/handlers/code/evidence-contracts.ts`、`evidence-reader.ts` 与 `recover-handler.ts` 已清除 RFC-4403 Story A/B、migration reader、待 Story C 切换和旧 port 叙事，改以 RFC-6201 canonical code evidence/recover contract 描述；language evidence/conflict、line-number presentation noise、Verso merge、CodeMirror header fallback、`verbatim`/marker 与算法均保留。新增 code handler import/host-global/public-boundary fail-closed 契约，未修改 golden/expected。主 Agent 独立验收 Node/JSDOM 5 个 code contract 文件各 `38/38`，typecheck、五项静态 lint、`release:check`、`release:drill` 和 `git diff --check` 全部通过；代码提交 `344632c`。RFC-6201、P6.1、Story C/D 继续 `in-progress`。
2026-09-27 RFC-6201 Store C 第一窄批次已验收：normalize 阶段已从 `createStagePorts` 中拆出，新增 `src/stages/normalize/canonical-stage.ts` 的 stage-native host/input/port contract；生产 `canonical-stage-execution` 直接组合该 canonical normalize port 与其余阶段，再交给唯一五阶段 orchestrator。Node/JSDOM 定向 contract 各 `31/31`，主 Agent 独立复跑 `typecheck`、五项静态 lint、`release:check` 均通过；代码提交 `38f918f`。本批未修改 golden/expected，未删除 `ports.ts`（其余四阶段仍在迁移），RFC-6201、Story C/D 与 P6.1 继续 `in-progress`。
2026-09-27 RFC-6201 Store C 第二窄批次已验收：export 阶段已从 `createStagePorts` 中拆出，新增 `src/stages/export/canonical-stage.ts` 的 stage-native host/input/port contract；生产 `canonical-stage-execution` 直接组合 canonical normalize/export ports 与剩余三阶段，再交给唯一五阶段 orchestrator。Node/JSDOM 定向 export contract 各 `31/31`，主 Agent 独立复跑 typecheck、五项静态 lint、`release:check` 均通过；代码提交 `2618bbe`。本批未修改 golden/expected，find/recover/filter 仍待迁移，RFC-6201、Story C/D 与 P6.1 继续 `in-progress`。
2026-09-27 RFC-6201 Store C 第三窄批次已验收：find 阶段已从 `createStagePorts` 中拆出，新增 `src/stages/find/canonical-stage.ts` 的 stage-native host/input/port contract；生产 `canonical-stage-execution` 直接组合 canonical find/normalize/export ports 与 recover/filter，再交给唯一五阶段 orchestrator。`contentSelector` 仍保留为用户显式输入边界。Node/JSDOM find 相关定向集合各 `58/58`，主 Agent 独立复跑 typecheck、五项静态 lint、`release:check` 均通过；代码提交 `21434ff`。本批未修改 golden/expected，recover/filter 仍待迁移，RFC-6201、Story C/D 与 P6.1 继续 `in-progress`。
2026-09-27 RFC-6201 Store C Recover 接线批次已验收：新增 `src/stages/recover/canonical-stage.ts`，将 recover host/input/port contract 从 `createStagePorts` 中拆出；生产 `canonical-stage-execution` 直接组合 canonical recover port，保留 metadata-block、footnote/callout/math/code/media 顺序、media resource bridge、source URL、null-root passthrough、changes envelope、profile step 与异常传播。主 Agent 独立验收 Recover 相关 Node/JSDOM 10 个 contract 文件各 `71/71`，`npm run typecheck`、五项 lint、`npm run release:check` 与 `git diff --check` 全部通过；代码提交 `0f6675e`。`ports.ts`/`createStagePorts` 空壳清理、Store D 退役与最终 rebaseline 仍未完成，RFC-6201、Story C/D 与 P6.1 继续 `in-progress`。
2026-09-27 RFC-6201 Store C cleanup 已验收：删除 `src/stages/ports.ts` 与 `createStagePorts`，将 `PipelineAttemptInput`/`StageHost` 等共享契约归位到 `src/stages/canonical-input.ts`，五阶段生产组合只依赖 canonical stage factories。主 Agent 独立串行全量 Node `318/2258` 全通过，JSDOM `318` 文件、`2257` 通过、`1` 个深树 fixture skip；typecheck、五项 lint、`release:check` 与 `git diff --check` 全通过，代码提交 `bae98f7`。Store C 的生产 adapter wiring 已清零，但 Store D 的旧门禁/迁移材料退役、Profile/capability 与 golden rebaseline 尚未完成，RFC-6201、Story C/D 与 P6.1 继续 `in-progress`。
2026-09-27 RFC-6201 Store D 最终材料边界收口已验收：残余扫描确认旧版本兼容 gate、family migration/dual-run harness、legacy/new rollback 材料、`tests/expected/intermediate` 与旧 golden 活动 gate 均零可达且由 fail-closed contract 锁定；历史 Markdown expected 已于提交 `2b4a821` 删除；生产 `src` 唯一残余的已删迁移材料引用（`text-policy.ts` dual-run 注释）已删除，代码提交 `9e7dd7c`。canonical hard-fork manifest/full-manifest 与 capability/degradation final summary 为唯一 active 行为基线；普通 release candidate rollback drill 完整保留（drill 6/6、pipeline 5/5）。Store D 定向 6 文件 36/36、typecheck、五项 lint、`release:check`、`release:drill`、`git diff --check` 全部通过；全量基线 Node 318/2258、JSDOM 2257/2258+1 skip。Store D 关闭为 `implemented`；RFC-6201 与 P6.1 继续 `in-progress`，剩余阻塞仅属 Story C 的 residual algorithm/Profile/golden 证据。
2026-09-27 normalize footnotes 重复调用幂等性收口：审计确认 `standardizeFootnotes` 重复调用幂等 residual 已完成，最新状态不再将 normalize footnote 重复调用幂等性列为 pending；此前批次日志中的“仍是 residual”表述仅为历史时点记录。代码提交 `b5083a0`，另于提交 `e34a61a` 补充主 Agent fail-closed 多 canonical-looking sections 负例测试。主 Agent 独立验收：定向 Node/JSDOM 各 3 个文件 `14/14`；全量 Node `319/2263` 通过；JSDOM `319` 文件、`2262` 通过加 `1` skip；typecheck、五项 lint、`release:check`、`release:drill`、`git diff --check` 全绿。未修改 golden，其余 residual 与 Store 结论不变，Story C、RFC-6201 与 P6.1 继续 `in-progress`（Story D 已 `implemented`，保持不变）。
