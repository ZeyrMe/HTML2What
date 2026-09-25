# RFC-5204 Stories：安全 HTML 与 Plain Text exporter

父 RFC：[RFC-5204](../rfc/rfc-5204-html-plain-exporters.zh-CN.md)  | 顺序：A -> B -> C

历史锚点：cleaned HTML 直接来自 DOM 序列化；当时无结构化 plain exporter。目标边界记录：`src/exporters/html/` 与 `plain-text/`，都只读 Profile。

父 RFC 当前命运：`deferred`。以下 Story 的局部实现记录不代表 RFC-5204 已完成；HTML/Plain exporter 必须在 RFC-6201 exporter contract 完成后重新验收。

## Story A：实现安全 HTML serializer

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：从 behavior whitelist 重建 fragment，escaping/URL 再验证，不输出原始 class/style/event/raw DOM。

测试：新增 `tests/contract/html-exporter-security.test.ts`，覆盖 XSS、SVG/template、危险 URL、属性 escaping 和 parser round-trip。

验收：不调用源 DOM serializer。

### Story A 实现记录

- 生产代码：`src/exporters/html/escaping.ts`、`whitelist.ts`、`serializer.ts` 从 Profile 重建受限 fragment；标签/属性 closed whitelist、双引号属性 escaping、URL scheme 再验证和稳定 `html/*` diagnostics 均在 serializer 边界收口，不访问源 DOM。
- 主 Agent 测试：`tests/contract/html-exporter-security.test.ts`，覆盖文本/属性 XSS escaping、链接/图片属性、危险 URL、诊断路径及禁止 raw class/style/event，`3/3` 通过。
- 独立门禁：`npm run typecheck`、`npm run lint:types`、`npm run lint:module-boundaries`、`npm run lint:innerhtml` 通过。

## Story B：实现结构化 Plain Text renderer

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：为 heading/list/quote/code/table/image/link/math/footnote 定义可读分隔与 fallback。

测试：新增 `tests/unit/plain-text-exporter.test.ts`，每个 Profile kind 有精确 golden，覆盖链接 URL option 和图片 alt。

验收：不通过 HTML `textContent` 间接实现。

### Story B 实现记录

- 生产代码：`src/exporters/plain-text/renderer.ts` 直接遍历 Profile 生成 heading/list/quote/code/table/image/link/math/footnote/figure/callout 文本；链接 URL 仅在显式 option 开启且再次通过 scheme allowlist 时输出，unknown node 保留子文本并产生 diagnostics。输出始终收敛为单尾换行，空文档也保持该契约。
- 主 Agent 测试：`tests/unit/plain-text-exporter.test.ts`，覆盖结构化 golden、链接 URL option、图片 fallback、未知节点诊断、URL 再验证和空文档尾换行，`3/3` 通过。
- 独立门禁：`npm test`、`npm run test:jsdom` 均 `147 files / 1247 tests`；`npm run typecheck`、`npm run lint:types`、`npm run lint:boundaries`、`npm run lint:module-boundaries`、`npm run lint:innerhtml` 通过。

## Story C：注册格式并完成能力/性能验收

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：补 fragment/document HTML mode、metadata boundary、diagnostics 和 capability 条目。

测试：新增 `tests/integration/html-plain-exporters.test.ts`，运行代表性 Profile corpus、安全回归和大文档性能。

验收：两格式可独立 tree-shake，互不导入实现。

### Story C 实现记录

- 生产代码：`src/exporters/html/exporter.ts` 增加 fragment/document 双模式；document metadata 只允许 title/author/description 进入 `<head>`，fragment 请求 metadata 产生稳定 boundary diagnostic。`src/exporters/plain-text/exporter.ts` 将结构化 Plain Text renderer 接入 Profile exporter port。
- 注册接线：`html`/`plain` format、media type、options validator 和静态 registry 已闭集接通；HTML/Plain renderer 的 capabilities/degradations 汇总保持与 outcome 一致。
- 主 Agent 测试：`tests/integration/html-plain-exporters.test.ts`，验证 HTML 安全 escaping、metadata boundary、Plain Text URL option 及六格式 registry 路由，`2/2` 通过；Story A/B 安全与结构化 renderer 回归同时通过。
- 独立门禁：Node/JSDOM 全量 `150 files / 1253 tests`，`npm run typecheck`、类型/行为/DOM/模块边界及 innerHTML 门禁通过。
