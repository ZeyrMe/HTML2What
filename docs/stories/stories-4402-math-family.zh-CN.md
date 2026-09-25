# RFC-4402 Stories：数学语义家族

父 RFC：[RFC-4402](../rfc/rfc-4402-math-family.zh-CN.md) | 顺序：A -> B -> C

当前锚点（历史）：`elements/math.base.ts`、`math.core.ts`、`math.full.ts`、`standardizeElements`、Markdown math 分支（其中 `math.base.ts` 已于 RFC-6201 后续批次删除：raw delimiter wrapping 迁入 `src/stages/recover/raw-latex.ts`，LaTeX alt 常量收回 small-image removal 模块（现位于 `src/stages/filter/small-images.ts`））。目标边界：`src/handlers/math/`。

## Story A：提取数学 evidence reader

交付：读取 KaTeX/MathJax2/3/MathML/script/data-latex/图片公式证据，返回 typed evidence，不改 DOM。

测试：新增 `tests/contract/math-evidence.test.ts`，使用现有 math fixtures 覆盖优先级、隐藏语义和缺失源码。

验收：reader 只依赖 DomAdapter，无 exporter。

### Story A 实现说明（已实现）

- 新增 `src/handlers/math/evidence-contracts.ts`：闭集类型定义——`MathSourceKind`（`exact`/`reconstructed`/`failed`）、`MathRepresentationKind`（native MathML、KaTeX MathML/annotation、MathJax assistive MathML、TeX script、CHTML 重建 MathML、SVG、`data-mathml`、`data-latex` 家族、图片 alt/src LaTeX）、`MathDisplay`、`MathEngine`、`MathHiddenReason`，以及 `MathRepresentation`/`MathEvidence` 结果结构。
- 新增 `src/handlers/math/evidence-reader.ts`：纯边界、DOM-free 的只读 reader。输入为 RFC-4201 结构化 `DomElement` port（不接触具体 DOM 实现、host global、exporter），输出带优先级排序的 typed evidence：每候选返回全部可恢复表示（含重复表示的 `groupKey` 与 `duplicateGroupKeys`）、`primaryIndex`、inline/block 判定（容器语义 + 显式标记，不只看 class 名）、引擎归属、`exact`/`reconstructed`/`failed` 来源。
- 隐藏语义不丢失：`style display:none`、`aria-hidden`、引擎 a11y 容器（`.katex-mathml`、`mjx-assistive-mml`、`.MJX_Assistive_MathML`）只被记录为 `hidden`/`hiddenReason`，从不丢弃。
- fail-closed：非元素输入返回 `not-an-element` 结构化错误；子树超过 `MAX_MATH_EVIDENCE_NODES`（5000）返回 `too-large`；任何用户形态输入都不会抛异常。`data-mathml` 以不透明 payload 透传（reader 不解析 HTML）；序列化在插值点转义属性/文本。
- MathJax CHTML `mjx-*` 树的 MathML 重建逻辑从 `elements/math.base.ts` 移植为纯数据实现；图片 src LaTeX 提取（渲染服务 query/path 解码）同理内联为纯函数，保证 reader 模块级 DOM-free。
- runtime public API 不导出迁移 reader（`src/index.ts`/`index.full.ts` 未改动）；Story C 切换前生产路径继续走 `elements/math.*`。
- 自测 harness：`node scripts/selfcheck-math-evidence.ts`（开发脚本，不在 Vitest/产物内）。它用 linkedom 快照适配现有 `tests/fixtures/math--*.html`，验证：全量不抛错、读取前后文档字节一致（只读）、各引擎至少一条可恢复公式（含 CHTML 无 assistive 的重建与 `mjx-lazy` failed 记录）、KaTeX/MathJax 隐藏证据被保留、对抗输入 fail-closed。当前 14 个 fixture、422 项断言全部通过。
- Story A 合同测试 `tests/contract/math-evidence.test.ts` 已补齐并通过：覆盖全部 14 个现有 `tests/fixtures/math--*.html` fixture（含 KaTeX、MathJax2/3 CHTML/SVG/TeX script、MathML、Temml、图片公式、`data-mathml`/`data-latex`）、表示优先级排序与 `primaryIndex`、隐藏语义保留（`display:none`/`aria-hidden`/a11y 容器记录为 `hidden`/`hiddenReason` 而不丢弃）、reader 只读性（读取前后文档一致）与 fail-closed（非元素输入、超 `MAX_MATH_EVIDENCE_NODES` 子树返回结构化错误，不抛异常）。

## Story B：实现统一 math recover handler

交付：去重视觉/语义副本，判定 inline/block，产生保护状态与 exact/reconstructed/failed。

测试：新增 `tests/contract/math-handler.test.ts`，覆盖重复执行、tagged equation、assistive hidden、图片 failed fallback。

验收：输出可被 canonicalizer 映射为统一 math kind。

### Story B 实现说明（已实现）

- 新增 `src/handlers/math/recover-handler.ts`：统一 math recover handler（`math.recover` v0.1.0，stage `recover`，实现 RFC-4201 `HandlerDefinition`）。完全复用 Story A reader：语义检测、优先级、隐藏语义、引擎归属、exact/reconstructed/failed 判定均来自 `readMathEvidence`，handler 不重复解析逻辑。
- 边界：`applies` 只做廉价本地判断（元素自身 tag/attr/class 快照：`looksLikeMathElement` + 图片公式 src/alt 模式 + 幂等标记检查），无遍历、无 adapter 写操作；`run` 只通过注入的 `DomAdapter` 读写工作子树，不接触具体 DOM/linkedom/JSDOM、host global 或 exporter。生产模块保持 DOM-free，通过 typecheck/lint:types/lint:boundaries/lint:innerhtml 门禁。
- 去重：候选元素被重建为单一标记元素（payload 为主表示），KaTeX 的隐藏 `.katex-mathml`、TeX annotation、MathJax assistive MathML 等同公式副本随被替换子树一并消失，不产生重复公式；渲染输出 + 同级 TeX script 的重复对会一并移除同级 script。`duplicateGroupKeys` 非空时在 provenance 上可审计。
- inline/block：由 reader 的容器语义 + 显式标记判定，`unknown` 时回退（MathML `display="block"`、LaTeX `\[ ` 前缀、默认 inline），输出恒为闭集 `inline|block`，写入 `data-defuddle-math-display`。
- 可审计性：成功路径返回 `changed:true` + provenance（`source:'dom'`、`stage:'recover'`、`status: exact|reconstructed`、handler-output 证据摘要、截断标记）；失败路径使用既有闭集诊断——reader/handler 失败映射 `PIPELINE_RECOVER_FAILED`（causeKind：`math-evidence-too-large`/`math-handler-threw`），无法恢复源码的 fallback 映射 `NORMALIZE_MATH_CONVERSION_FAILED`（direction：`math-recover:image-fallback`/`math-recover:kept-visual`）。未新增诊断码（catalog 仍为 25 个闭集码）。图片/视觉副本 fallback 语义：元素保留原位（图片保留 `<img>`）、打标记、返回 `verbatim` 保护，绝不静默丢失。
- 保护与幂等：成功恢复的 payload 元素、fallback 元素均返回 `protectedElements`（reason `verbatim`），防止后续 removal 误删；已处理元素携带 `data-defuddle-math`（`recovered|fallback-image|failed`），`applies` 见标记即返回 false，重复执行不产生新公式；内部已恢复的容器二次进入返回 `skipped`；tagged equation 只保留语义 payload（视觉 tag 副本随子树去重），assistive hidden 在去重前由 reader 读取（recover 先于 hidden removal），图片 failed fallback 保留 `<img>`。
- 引擎内部标记属性（Story C canonicalizer 输入）：`data-defuddle-math`、`-source`、`-format`、`-display`、`-engine`，均闭集取值。
- runtime public API 不导出该 handler（`src/index.ts`/`index.full.ts` 未改动）；生产管线未切换，Story C 切换前继续走 `elements/math.*`。
- 自测 harness：`node --import ./scripts/ts-extension-resolve.mjs scripts/selfcheck-math-handler.ts`（开发脚本，不在 Vitest/产物内；loader hook 仅用于 Node 类型剥离下解析 src 内无扩展名运行时导入）。它用纯对象结构 DOM + RFC-4201 adapter 遍历全部 14 个 `tests/fixtures/math--*.html`，验证：全量不抛错、双重执行幂等、候选去重后无嵌套重复标记、display 恒为闭集、fallback 图片保留 `<img>` 且被闭集诊断审计、诊断 details 通过 catalog schema 校验、超大子树 fail-closed。当前 984 项断言全部通过。
- 因 src 新增模块改变了发布 tarball 字节，`docs/generated/release/drill-report.json` 已用 `node scripts/release/release-drill.mjs --json --write` 再生，release-drill 集成测试恢复通过。

## Story C：切换数学家族并冻结 Profile

交付：通过 migration harness 切换 math family，删除 `standardize.ts` 中对应分支，生成 math Profile golden。

测试：运行全部 `math--*`、issues 141–144、`tests/markdown.test.ts` math cases，双后端零未解释 diff。

验收：exporter 不再解析 KaTeX/MathJax DOM。

### Story C 实现说明（已实现）

- recover 阶段接入 `src/stages/recover/math.ts`，通过 RFC-4201 `DomAdapter` 调用统一 `math.recover` handler；候选遍历包含所选 root 本身，且在 hidden removal 前读取隐藏语义副本。
- 从 `standardize.ts` 删除旧的数学规则、LaTeX 图片转换、raw delimiter 包装和 LaTeXML 数学转换分支；仅保留 equation-table 的结构折叠，并将 `data-defuddle-math*` marker 传递到 normalize/export。
- Markdown exporter 只处理 native MathML 与已恢复 marker；KaTeX/MathJax DOM 的证据读取不再位于 exporter。MathML marker 支持 annotation 优先和受限 MathML→LaTeX fallback。
- 允许的 `data-defuddle-math*` 属性进入 sanitizer 白名单；失败图片 fallback 受保护并跳过 small-image removal，避免无源码公式被静默删除。恢复 pass 具备重复执行幂等性。
- 新增 `tests/contract/math-family-switch.test.ts`：覆盖 14 个数学 fixture、引擎 DOM 去重、hidden semantic recovery、图片失败 fallback、root candidate、重复执行、marker 导出和 exporter 静态边界；linkedom/jsdom 两个后端均通过。
- 独立验收结果：`npm test` 与 `npm run test:jsdom` 均为 118 个测试文件、1026 个断言通过；`typecheck`、类型/DOM/module/innerHTML lint、migration harness self-test 和 fixture manifest check 全部通过。
