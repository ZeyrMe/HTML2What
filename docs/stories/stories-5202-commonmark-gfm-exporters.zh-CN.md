# RFC-5202 Stories：CommonMark 与 GFM exporter

父 RFC：[RFC-5202](../rfc/rfc-5202-commonmark-gfm-exporters.zh-CN.md)  | 顺序：A -> B -> C

历史锚点：legacy Markdown/Turndown 行为、`tests/markdown.test.ts`。目标边界记录：`src/exporters/commonmark/` 与 `gfm/` 共享纯 markdown primitives。

父 RFC 当前命运：`deferred`。以下 Story 的局部实现记录不代表 RFC-5202 已完成；CommonMark/GFM 必须在 RFC-6201 exporter contract 完成后重新验收。

## Story A：抽取标准 Markdown primitives

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：实现 fence、escaping、list indentation、link destination、block separator 策略，不包含方言条件。

测试：新增 `tests/unit/markdown-primitives.test.ts`，覆盖现有 links/fences/spacing/table pipe 边界。

验收：legacy exporter 可复用但输出不变。

### Story A 实现记录

- 生产代码：`src/exporters/commonmark/primitives.ts` 提供纯函数 primitives 和可注入策略，覆盖动态 fence、文本/表格 escaping、CommonMark code span、列表缩进、链接目标/标题和 block separator；无 DOM、host global 或 flavor 条件依赖。
- 主 Agent 测试：`tests/unit/markdown-primitives.test.ts`，覆盖 fence 边界、注入式 escaping、code span、嵌套列表、链接目标、标题和稳定 block spacing，`4/4` 通过。
- 独立门禁：`npm run typecheck`、`npm run lint:types`、`npm run lint:module-boundaries`、`npm run lint:innerhtml` 通过。

## Story B：实现 CommonMark exporter

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：Profile visitor 只输出 CommonMark 标准语法，非标准 behavior 按 matrix 降级。

测试：新增 `tests/contract/commonmark-exporter.test.ts`，跑选定 CommonMark spec examples、round-trip parser 辅助检查和项目 Profile fixtures。

验收：不泄漏 table/task-list/strikethrough 等 GFM 扩展。

### Story B 实现记录

- 生产代码：`src/exporters/commonmark/renderer.ts` 与 `exporter.ts` 从已验证 Profile 生成严格 CommonMark；table/math 使用安全 raw-HTML fallback，delete/footnote/callout/unknown 使用可读降级并返回 capabilities、degradations 和 diagnostics，`failurePolicy: 'fail'` 可拒绝降级输出。
- 主 Agent 测试：`tests/contract/commonmark-exporter.test.ts`，覆盖转义、table/task-list/strikethrough/footnote 语法隔离、HTML fallback、lossy/fail outcome 与并发状态隔离，`3/3` 通过。
- 独立门禁：`npm test`、`npm run test:jsdom` 均 `147 files / 1247 tests`；`npm run typecheck`、`npm run lint:types`、`npm run lint:boundaries`、`npm run lint:module-boundaries`、`npm run lint:innerhtml` 通过。

## Story C：实现 GFM exporter

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：在独立策略中支持 table/task list/strikethrough/autolink，不修改 CommonMark renderer。

测试：新增 `tests/contract/gfm-exporter.test.ts`，覆盖各 GFM extension、与 CommonMark 差异和 unsupported fallback。

验收：两个 exporter capability 独立，模块间仅共享 primitives。

### Story C 实现记录

- 生产代码：`src/exporters/gfm/strategy.ts`、`renderer.ts`、`exporter.ts` 提供独立 GFM 策略；table、task list、strikethrough、autolink 和 alert 均由 GFM 专属实现，非原生行为返回 capabilities/degradations。
- 注册接线：`ExportFormat`/`MarkdownFlavor` 扩展为闭集，`markdown` dispatcher 支持四种 Markdown flavor，独立 `gfm` format 进入静态 registry。
- 主 Agent 测试：`tests/contract/gfm-exporter.test.ts`，验证 GFM 扩展输出、降级汇总和 CommonMark 隔离，`2/2` 通过。
- 独立门禁：Node/JSDOM 全量 `150 files / 1253 tests`，`npm run typecheck`、类型/行为/DOM/模块边界及 innerHTML 门禁通过。
