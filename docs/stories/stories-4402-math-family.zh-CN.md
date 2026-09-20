# RFC-4402 Stories：数学语义家族

父 RFC：[RFC-4402](../rfc/rfc-4402-math-family.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`elements/math.base.ts`、`math.core.ts`、`math.full.ts`、`standardizeElements`、Markdown math 分支。目标边界：`src/handlers/math/`。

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

## Story C：切换数学家族并冻结 Profile

交付：通过 migration harness 切换 math family，删除 `standardize.ts` 中对应分支，生成 math Profile golden。

测试：运行全部 `math--*`、issues 141–144、`tests/markdown.test.ts` math cases，双后端零未解释 diff。

验收：exporter 不再解析 KaTeX/MathJax DOM。

