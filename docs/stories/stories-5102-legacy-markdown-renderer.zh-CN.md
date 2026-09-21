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

### Story B 实现说明（已实现）

- 扩展 `src/exporters/legacy-markdown/profile/renderer.ts`：list/listItem 使用确定性 tab indentation 支持嵌套列表，blockquote 使用逐行引用，table 按最宽行补齐 ragged cells 并在最后统一转义 pipe，figure 合并正文与 caption，link/image/codeBlock 输出 legacy Markdown 结构。
- 图片只读取已验证 Profile image 的 `src`、`alt`、`title` 语义字段；不读取网页 base/head 或执行 URL 解析/网络访问。Profile resource registry 仍由上游 Profile 边界提供，renderer 不持有或修改其状态。
- 新增 `src/exporters/legacy-markdown/profile/frontmatter.ts`：只从 `metadata.claims` 按固定 key 顺序选择最高 confidence claim，安全转义 YAML 双引号和换行；`common.includeFrontmatter` 仅控制纯前缀，不访问 DOM/head/base。
- Story B 已完成的 list/blockquote/table/figure/link/image/code 不再产生 Story A 的降级；math/footnote/callout 继续保留到 Story C 的显式 degradation。

### Story B 独立验收（已通过）

- `tests/unit/legacy-profile-renderer-structure.test.ts`：4 个用例覆盖 nested list、blockquote、ragged table/pipe escaping、link/image/code、figure 和 metadata-only frontmatter。
- 独立验收命令：双 DOM 全量测试、`npm run typecheck`、类型/DOM/module-boundary/innerHTML/behavior 静态门禁、`npm run build` 与 `npm run release:drill`。

## Story C：实现特殊语义并切换

交付：支持 math/footnote/callout 与 diagnostics，双跑后替换 normalized HTML renderer。

测试：新增 `tests/integration/legacy-profile-renderer.test.ts`，运行全部 209 golden、math/code/footnote/callout 精确子集。

验收：零未解释 diff，旧 DOM renderer 生产调用归零。

### Story C 实现说明（生产代码已落地；测试与双跑验收旧主 Agent 负责）

- `src/exporters/legacy-markdown/profile/renderer.ts`：`mathBlock`/`mathInline` 输出 `$$…$$`/`$…$` 正式语义，能力记为 `exact`，不再产生 plain-text degradation；`callout` 以 `> [!kind]` + 逐行引用正文的稳定格式成为正式语义（与旧 DOM renderer 的 alert 格式同构，标题/fold 等 Profile 未携带的字段不伪造）。
- `footnoteRef` 输出稳定 `[^label]`：Profile 携带 `footnotes` 定义集合时，先构建 definitions/index 映射（主键为定义 id，RFC-3103 校验器即用 id 绑定 reference；可选 label 作为次级别名），引用内联解析为定义的 label（缺 label 时用 id），并在文档末尾按 Profile 顺序追加 `[^key]: content` 定义段（续行缩进四空格）。缺定义时（含集合缺失）保留 `[^reference]` 原样输出并记录稳定诊断 `legacy-md/footnote-ref-without-definition`，不静默丢失。
- `src/profile/document.ts`：`DocumentProfile` 新增可选 `footnotes` 集合（RFC-3102 `FootnoteDefinition` 形状，type-only 引用）；`src/profile/validation/validator.ts` 的顶层字段白名单相应加入 `footnotes`（全局不变量检查早已支持 duplicate-id / dangling-ref 校验，集合存在时悬空引用在校验边界 fail-closed，renderer 永远拿不到带悬空引用且带定义集合的 Profile）。
- `src/exporters/registry.ts`：`LegacyProfileMarkdownExporter` 接入 `BUILT_IN_EXPORTER_REGISTRY`，替换 `markdown` 条目的 `renderer: null`；依赖方向为 registry → exporter → renderer/contracts，无循环依赖，`profile/*` 仍为 type-only，通过 module-boundary 门禁。P2 `NormalizedHtml` 适配器未改动。
- 已知测试锚点更新（主 Agent 验收时处理）：`tests/unit/exporter-registry.test.ts` 中「renderer 为 null / renderer-unavailable」断言钉住的是 Story C 之前的状态，接线后该断言预期失败；其余 1159 个测试全绿。
