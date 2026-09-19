# RFC-5204 Stories：安全 HTML 与 Plain Text exporter

父 RFC：[RFC-5204](../rfc/rfc-5204-html-plain-exporters.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：当前 cleaned HTML 直接来自 DOM 序列化；无结构化 plain exporter。目标边界：`src/exporters/html/` 与 `plain-text/`，都只读 Profile。

## Story A：实现安全 HTML serializer

交付：从 behavior whitelist 重建 fragment，escaping/URL 再验证，不输出原始 class/style/event/raw DOM。

测试：新增 `tests/contract/html-exporter-security.test.ts`，覆盖 XSS、SVG/template、危险 URL、属性 escaping 和 parser round-trip。

验收：不调用源 DOM serializer。

## Story B：实现结构化 Plain Text renderer

交付：为 heading/list/quote/code/table/image/link/math/footnote 定义可读分隔与 fallback。

测试：新增 `tests/unit/plain-text-exporter.test.ts`，每个 Profile kind 有精确 golden，覆盖链接 URL option 和图片 alt。

验收：不通过 HTML `textContent` 间接实现。

## Story C：注册格式并完成能力/性能验收

交付：补 fragment/document HTML mode、metadata boundary、diagnostics 和 capability 条目。

测试：新增 `tests/integration/html-plain-exporters.test.ts`，运行代表性 Profile corpus、安全回归和大文档性能。

验收：两格式可独立 tree-shake，互不导入实现。

