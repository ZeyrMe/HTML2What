# RFC-4403 Stories：代码块语义家族

父 RFC：[RFC-4403](../rfc/rfc-4403-code-family.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/handlers/code/`、`src/stages/recover/code.ts`、Markdown fence Profile。目标边界：统一 recover 输入与 exporter 输出之间的代码语义。

## Story A：提取语言与行号 evidence

交付：识别 native/Prism/highlight.js/Pygments/Chroma 等语言 class 和行号容器，返回证据与别名。

测试：新增 `tests/contract/code-evidence.test.ts`，覆盖现有 codeblocks fixtures、语言缺失和冲突 evidence。

验收：不猜测无证据语言。

### Story A 实现说明（已实现）

- 新增 `src/handlers/code/evidence-contracts.ts` 与 `evidence-reader.ts`，通过 RFC-4201 `DomElement` 结构端口读取 native、Prism、highlight.js、Pygments、Chroma、Rouge、SyntaxHighlighter、Shiki/rehype-pretty-code 证据。
- 语言证据按显式属性、class 约定、bare class 和 header label 分级排序，别名归一到稳定标识并保留原始 aliases；无证据时返回空语言集合，不猜测语言；同优先级不同稳定标识会设置 `languageConflict`。
- 识别 Chroma/Pygments/Rouge/hljs/Prism/React line-number/flex gutter 等行号容器，记录首个可解析行号；读取 data-title/data-caption/data-filename/figcaption/header caption，不移动或修改节点。
- reader 只读、DOM-free、可重复且有节点预算 fail-closed；未加入 runtime public API。
- 独立契约测试覆盖 19 个代码 fixture、别名/缺失语言/同级冲突、行号/caption/highlighter、reader 只读、超限输入和 public API 面；linkedom/jsdom 两个后端均通过。

## Story B：实现 code recover/normalize handler

交付：去除视觉 token/行号但保留准确源码、空白、caption/language；合并明确连续块。

测试：新增 `tests/contract/code-handler.test.ts`，覆盖 token span、行号、尾换行、特殊字符、重复执行。

验收：handler 不决定 Markdown fence。

### Story B 实现说明（已实现）

- 新增 `src/handlers/code/recover-handler.ts`，统一处理 native、Prism、highlight.js、Pygments、Chroma、Rouge、SyntaxHighlighter、Shiki/rehype-pretty-code、CodeMirror 与 Verso 代码片段；所有 DOM 读写均通过 RFC-4201 `DomAdapter`。
- 以 DOM text semantics 重建单一 `pre > code`：token span 只贡献一次文本，行号 gutter、flex gutter、toolbar、button、style、svg、hover chrome 均不进入源码；保留特殊字符、源码空白、尾换行和 `<pre>` 的首换行规则；CodeMirror 只读取 `.cm-content`。
- 在 marker `data-defuddle-code="recovered"` 上记录高亮器、无冲突语言和 caption evidence；缺少或冲突的语言证据不猜测；`verbatim` protection marker 保证后续 pipeline 不移除源码。
- 仅合并明确连续且同语言的 Verso `hl lean` 片段，普通相邻 code block 保持分离；前后双向合并及 recovery marker 保证重复执行幂等。reader 或提取超限时原节点 fail-closed 保留并标记 `fallback`，诊断使用闭集 `PIPELINE_RECOVER_FAILED`。
- 新增独立契约测试覆盖上述行为、失败保留、幂等和 public API 边界；linkedom 全量 120 文件/1041 用例、jsdom 全量 120 文件/1041 用例均通过。

## Story C：切换代码家族并冻结 Profile

交付：迁移 `elements/code.ts` 与相关 standardize 分支，生成 code Profile golden。

测试：运行全部 `code-blocks--*`/`codeblocks--*`、issues 159/168 与 Markdown fenced-code cases，零未解释 diff。

验收：language/class 语义只存在于 Profile 字段。

### Story C 实现说明（已实现）

- 新增 `src/stages/recover/code.ts` 与共享 `standard-dom-adapter.ts`，在 hidden-element removal 前接入 `recoverCodeFamily`；删除 `src/elements/code.ts` 及 `standardize` 中旧 `codeBlockRules`、`wrapPreformattedCode`、Verso legacy merge 分支，仅保留必要的 `code > pre` nesting 修复。
- 统一 handler 读取 Story A evidence，canonicalize alias/data-lang，处理 CodeMirror header、无 wrapper 代码、GitHub/Rouge table、Verso 明确连续片段与空片段，并清除 toolbar/header chrome；恢复结果带 `data-defuddle-code="recovered"` 和 exporter 使用的 `data-lang` marker。
- Profile 只冻结语言与源码语义，不在 recover 阶段决定 fence；legacy exporter 继续负责 fence 输出。无语言或冲突证据保持无语言，避免从任意 class 猜测。
- 更新 4 个有意 golden（`markdown`、`bash`、无语言、`javascript` 及源码 tab 缩进），并登记 `docs/generated/release/golden-explanations.json`，发布 pipeline 的 unexplained-diff gate 保持可复现。

### Story C 独立验收（已通过）

- `tests/contract/code-family-switch.test.ts`、`code-handler.test.ts`、`code-evidence.test.ts`：20/20 通过；覆盖接线、alias/data-lang、CodeMirror、Verso merge/空片段、删除旧模块边界和 exporter fence。
- `npm test`：121 文件、1046 用例通过；`npm run test:jsdom`：121 文件、1046 用例通过。
- `npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`git diff --check` 通过；release pipeline dry-run 与 simulated-failure 契约通过。
