# RFC-5102 Stories：Legacy Markdown Profile renderer

父 RFC：[RFC-5102](../rfc/rfc-5102-legacy-markdown-renderer.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：P2 迁移后的 legacy renderer、`frontmatter.ts`。目标边界：`src/exporters/legacy-markdown/`，只读 Profile。

## Story A：建立 Profile visitor 与文本策略

交付：实现 exhaustive visitor、escaping、whitespace 和 block separator，对 text/paragraph/heading/inline basics 输出兼容文本。

测试：新增 `tests/unit/legacy-profile-renderer-basic.test.ts`，覆盖空白、转义、tight inline、标题和 unknown fallback。

验收：无 DOM/parser/source import。

## Story B：实现结构与资源映射

交付：支持 list/blockquote/table/figure/link/image/code 与 Resource registry；frontmatter 只读 Profile metadata。

测试：新增 `tests/unit/legacy-profile-renderer-structure.test.ts`，覆盖 ragged table、nested list、resource URL 和 frontmatter。

验收：不读取网页 base/head。

## Story C：实现特殊语义并切换

交付：支持 math/footnote/callout 与 diagnostics，双跑后替换 normalized HTML renderer。

测试：新增 `tests/integration/legacy-profile-renderer.test.ts`，运行全部 209 golden、math/code/footnote/callout 精确子集。

验收：零未解释 diff，旧 DOM renderer 生产调用归零。

