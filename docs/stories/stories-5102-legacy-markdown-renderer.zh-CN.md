# RFC-5102 Stories：Legacy Markdown Profile renderer

父 RFC：[RFC-5102](../rfc/rfc-5102-legacy-markdown-renderer.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：P2 迁移后的 legacy renderer、`frontmatter.ts`。目标边界：`src/exporters/legacy-markdown/`，只读 Profile。

## Story A：建立 Profile visitor 与文本策略

交付：实现 exhaustive visitor、escaping、whitespace 和 block separator，对 text/paragraph/heading/inline basics 输出兼容文本。

测试：新增 `tests/unit/legacy-profile-renderer-basic.test.ts`，覆盖空白、转义、tight inline、标题和 unknown fallback。

验收：无 DOM/parser/source import。

### Story A 实现说明（已实现）

- 新增 `src/exporters/legacy-markdown/profile/renderer.ts`、`text-policy.ts` 与 `exporter.ts`：visitor 对 24 个 `ProfileNodeKind` 做 exhaustive 分派，基础 text/paragraph/heading、emphasis/strong/delete、inline code、hard break 和 thematic break 输出兼容 Markdown。
- 文本策略集中在纯函数：显式 whitespace collapse、legacy escape table、代码 span delimiter、inline hard-break 和 block separator；不把格式决策散落到 visitor，也不读取 DOM/parser/source/rules。
- `unknownBlock` / `unknownInline` 保留子树内容并产生稳定 Profile path diagnostics；RFC-5102 Story B/C 尚未覆盖的结构以 `plain-text` degradation 显式记录，`failurePolicy: 'fail'` 会返回无 output 的 failure。
- `LegacyProfileMarkdownExporter` 实现 RFC-5101 `ProfileExporter` port，但尚未接入内置 registry；切换和双跑留给 Story C，P2 `NormalizedHtml` 适配器保持不变。

### Story A 独立验收（已通过）

- `tests/unit/legacy-profile-renderer-basic.test.ts`：5 个用例覆盖纯策略、基础 visitor 字节输出、unknown fallback 内容保留与诊断、拒绝降级和 Profile 只读性。
- 独立验收命令：双 DOM 全量测试、`npm run typecheck`、类型/DOM/module-boundary/innerHTML/behavior 静态门禁、`npm run build` 与 `npm run release:drill`。

## Story B：实现结构与资源映射

交付：支持 list/blockquote/table/figure/link/image/code 与 Resource registry；frontmatter 只读 Profile metadata。

测试：新增 `tests/unit/legacy-profile-renderer-structure.test.ts`，覆盖 ragged table、nested list、resource URL 和 frontmatter。

验收：不读取网页 base/head。

## Story C：实现特殊语义并切换

交付：支持 math/footnote/callout 与 diagnostics，双跑后替换 normalized HTML renderer。

测试：新增 `tests/integration/legacy-profile-renderer.test.ts`，运行全部 209 golden、math/code/footnote/callout 精确子集。

验收：零未解释 diff，旧 DOM renderer 生产调用归零。
