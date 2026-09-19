# RFC-4402 Stories：数学语义家族

父 RFC：[RFC-4402](../rfc/rfc-4402-math-family.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`elements/math.base.ts`、`math.core.ts`、`math.full.ts`、`standardizeElements`、Markdown math 分支。目标边界：`src/handlers/math/`。

## Story A：提取数学 evidence reader

交付：读取 KaTeX/MathJax2/3/MathML/script/data-latex/图片公式证据，返回 typed evidence，不改 DOM。

测试：新增 `tests/contract/math-evidence.test.ts`，使用现有 math fixtures 覆盖优先级、隐藏语义和缺失源码。

验收：reader 只依赖 DomAdapter，无 exporter。

## Story B：实现统一 math recover handler

交付：去重视觉/语义副本，判定 inline/block，产生保护状态与 exact/reconstructed/failed。

测试：新增 `tests/contract/math-handler.test.ts`，覆盖重复执行、tagged equation、assistive hidden、图片 failed fallback。

验收：输出可被 canonicalizer 映射为统一 math kind。

## Story C：切换数学家族并冻结 Profile

交付：通过 migration harness 切换 math family，删除 `standardize.ts` 中对应分支，生成 math Profile golden。

测试：运行全部 `math--*`、issues 141–144、`tests/markdown.test.ts` math cases，双后端零未解释 diff。

验收：exporter 不再解析 KaTeX/MathJax DOM。

