# RFC-5102 Stories：Legacy Markdown Profile renderer

父 RFC：[RFC-5102](../rfc/rfc-5102-legacy-markdown-renderer.zh-CN.md)  | 替代规划：[RFC-6101](../rfc/rfc-6101-hard-fork-new-engine.zh-CN.md)  | 顺序：A -> B -> C

状态：`superseded`。本 pack 的 renderer 和兼容 golden 是历史产品证据；新 exporter/golden 转移到 RFC-6101 Story A/C。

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

### Story C 实现说明（生产代码与双跑验收已完成）

- `src/exporters/legacy-markdown/profile/renderer.ts`：`mathBlock`/`mathInline` 输出 `$$…$$`/`$…$` 正式语义，能力记为 `exact`，不再产生 plain-text degradation；`callout` 以 `> [!kind]` + 逐行引用正文的稳定格式成为正式语义（与旧 DOM renderer 的 alert 格式同构，标题/fold 等 Profile 未携带的字段不伪造）。
- `footnoteRef` 输出稳定 `[^label]`：Profile 携带 `footnotes` 定义集合时，先构建 definitions/index 映射（主键为定义 id，RFC-3103 校验器即用 id 绑定 reference；可选 label 作为次级别名），引用内联解析为定义的 label（缺 label 时用 id），并在文档末尾按 Profile 顺序追加 `[^key]: content` 定义段（续行缩进四空格）。缺定义时（含集合缺失）保留 `[^reference]` 原样输出并记录稳定诊断 `legacy-md/footnote-ref-without-definition`，不静默丢失。
- `src/profile/document.ts`：`DocumentProfile` 新增可选 `footnotes` 集合（RFC-3102 `FootnoteDefinition` 形状，type-only 引用）；`src/profile/validation/validator.ts` 的顶层字段白名单相应加入 `footnotes`（全局不变量检查早已支持 duplicate-id / dangling-ref 校验，集合存在时悬空引用在校验边界 fail-closed，renderer 永远拿不到带悬空引用且带定义集合的 Profile）。
- `src/exporters/registry.ts`：`LegacyProfileMarkdownExporter` 接入 `BUILT_IN_EXPORTER_REGISTRY`，替换 `markdown` 条目的 `renderer: null`；依赖方向为 registry → exporter → renderer/contracts，无循环依赖，`profile/*` 仍为 type-only，通过 module-boundary 门禁。P2 `NormalizedHtml` 适配器未改动。
- 已知测试锚点已更新：`tests/unit/exporter-registry.test.ts` 不再断言 Story C 之前的 `renderer: null` 状态，registry 接线后的 renderer 可用性已纳入回归。

## 收口审查记录（历史中间检查，已被 2026-09-22 最终验收取代）

以下记录保留迁移过程中的证据链。它们描述的是当时的中间状态，不覆盖文档顶部 RFC-5102 当前 `superseded` 状态，也不代表旧 Markdown renderer 仍是现役验收目标。

### 真实验收证据（本轮实跑）

- RFC-5102 专属测试：`legacy-profile-renderer-basic`（5 用例）、`legacy-profile-renderer-structure`（4 用例）、`integration/legacy-profile-renderer`（6 用例）、`exporter-registry`（含 Story C renderer 接线断言，早已由前任 Agent 更新为期望非 null renderer）全部通过（4 文件 / 20 用例）。
- 全量 `npm test`：150 文件 / 1253 用例全绿（前任记录的「1159」为当时基线）。
- 门禁：`npm run typecheck`（root + tests + website）、`lint:types`、`lint:boundaries`、`lint:innerhtml` 全部通过；renderer/`text-policy`/`frontmatter` 无 DOM/parser/source 运行时依赖，`profile/*` 仅 type-only 引用，符合 RFC-5102 边界。

### 当时未满足的 Story C 验收（已完成）

1. **209 golden 双跑未执行（当时）**：随后已补齐管线级回归，当前 209 fixture 双跑证据见最终验收记录。
2. **零 diff 验收未满足（当时）**：随后已收口 callout、列表、表格、math 等差异；当前生产路径与零 diff 结果见最终验收记录。

### 建议

当时的建议是待 Profile 生产管线接线后再切换 RFC 状态；该前置工作已在最终验收中完成。上一轮未改 `tests/**` 的说明仅适用于当时检查，不代表当前状态。

### 脚注 ID 修复复核（2026-09-22）

- 执行 Agent 仅修复一个可隔离根因：`src/stages/normalize/profile-canonicalizer.ts` 新增可选共享 `NodeIdSequence`，bridge 在脚注定义子树与主内容树之间复用同一序列；Profile contract、callout schema 和其他行为保持不变。
- 主 Agent 新增 `tests/integration/legacy-profile-bridge-footnotes.test.ts`，验证跨两次 canonicalize 的节点 ID 全局唯一，并用真实 `#footnotes` DOM 走完 bridge → validate → registry exporter，输出 `Body[^alpha]` 与定义段。
- 独立验收：linkedom 与 `DOM=jsdom` 专属测试均通过（2/2）；`npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml` 全部通过；专属 renderer/registry 测试 13/13 通过。
- 脚注修复后的中间复跑结果（历史）：209 fixture 中 148 通过、62 失败；随后差异已继续收口，最终零 diff 结果见文末验收记录。

### Callout 语义增量复核（2026-09-22）

- 执行 Agent 扩展闭集 `ProfileCalloutKind`，增加现有 extractor vocabulary 的 aliases，并新增可选 `title`/`fold`（仅 `-`/`+`）字段；adapter 只接受闭集值，未知 DOM 类型不会原样进入 Profile。
- bridge 在私有 DOM 清理阶段提取 `.callout-title-inner` 到受控语义字段，不再无条件删除标题；legacy renderer 输出 `> [!kind] Title`、`> [!kind]- Title`，无标题的手工 Profile 仍输出裸 `> [!kind]`。
- 主 Agent 更新 `tests/unit/profile-validator.test.ts` 并扩展 `tests/integration/legacy-profile-bridge-footnotes.test.ts`，覆盖合法 `danger`、非法 kind/title/fold 和真实 info/faq callout 输出。
- 独立验收（历史中间结果）：相关测试 43/43、linkedom 与 `DOM=jsdom` 均通过；当时 209 fixture 生产路径为 152 通过、58 失败，后续已完成剩余差异收口。

### Story C 最终验收（2026-09-22）

- 主 Agent 收口列表深度、布局表换行、inline code 样式和 Profile canonicalizer 的块级样式包装；新增真实 fixture 回归覆盖 LessWrong nested list、Obsidian ordered-list/fence、Paul Graham attribution、Blogger attribution 与 nested layout table。
- linkedom 与 `DOM=jsdom` 全量测试均通过：151 个测试文件、1287 个用例；209 个 fixture 的 Markdown golden 全部一致，`tests/expected/**` 未修改。
- `npm run typecheck`、`npm run lint:types`、`npm run lint:behaviors`、`npm run lint:boundaries`、`npm run lint:module-boundaries`、`npm run lint:innerhtml` 和 `npm run build` 均通过。
- 已独立检查 `src/node.ts`、`src/index.full.ts`：生产 Markdown 路径只调用 Profile bridge，未调用旧 DOM renderer；Story C 两项验收标准均满足，RFC-5102 可进入 `implemented`。
