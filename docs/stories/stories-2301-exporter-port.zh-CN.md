# RFC-2301 Stories：Exporter port 与依赖方向

父 RFC：[RFC-2301](../rfc/rfc-2301-exporter-port.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/markdown.ts`、`index.full.ts`、`node.ts`。目标边界：`src/exporters/` 只依赖 normalized contract，绝不依赖 DOM/source/rules。

## Story A：定义过渡 exporter contract

交付：新增 `src/exporters/contracts.ts`，定义 `NormalizedHtml` brand、legacy flavor options 与 output/mediaType/diagnostics result。

测试：新增 `tests/unit/exporter-contracts.test.ts`，覆盖合法结果、配置默认值和输入 brand；类型测试阻止 Document 输入。

验收：模块 DOM-free。

## Story B：建立 LegacyMarkdownExporter adapter

交付：用薄 adapter 包装当前 `createMarkdownContent`，调用方只传 normalized HTML 与已计算 metadata，不传 URL/Document/rules。

测试：新增 `tests/contract/legacy-exporter.test.ts`，覆盖 code/math/table/link/image/footnote/callout 与 unknown fallback。

验收：现有 `tests/markdown.test.ts` 和 full bundle 输出不变。

## Story C：加入 import boundary 门禁

交付：新增 `scripts/check-module-boundaries.mjs`，禁止 `src/exporters/**` 导入 dom、sources、rules、stages；加入 package script/CI。

测试：新增 `tests/module-boundaries.test.ts` 或脚本自测 fixture，证明非法 import 失败、合法 profile import 通过。

验收：门禁不依赖易绕过的目录字符串注释，解析真实 import specifier。

