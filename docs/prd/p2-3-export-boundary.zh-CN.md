# P2.3 exporter 兼容边界

状态：`deferred`  | 依赖：P2.2  | 类型：历史 exporter 边界（新 contract 待重基线）

子 RFC：[RFC-2301](../rfc/rfc-2301-exporter-port.zh-CN.md)、[RFC-2302](../rfc/rfc-2302-legacy-markdown-extraction.zh-CN.md)

替代边界：[RFC-6201 新引擎四大契约](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md)。本 PRD 保留 exporter port 的历史设计记录；其中 `legacy-markdown` flavor、旧 golden 零差异和兼容输出承诺已被硬分叉目标废弃，后续只按 Profile/Exporter contract 重新验收。

## 目标

将 `createMarkdownContent` 与网页理解逻辑隔离，建立一个只接收“已处理内容”的兼容 exporter。当前 Markdown 输出保持不变，但 exporter 不得再寻找正文、读取 URL 规则或修改 DOM。

## 非目标

- 不在此 PRD 设计全部 Markdown 方言。
- 不改变换行、列表、表格等历史行为，除非 P0 已证明是 bug 且另有记录。
- 不实现 HTML、Plain Text 或 Obsidian exporter。

## 设计

兼容 exporter 接收过渡期 normalized HTML，以及明确的 `ExportOptions`；不能接收 `Document`、URL 或规则 registry。历史 API 通过薄适配器调用 `normalize -> compatibilityMarkdownExporter`。

```ts
interface ExportOptions { flavor?: 'legacy-markdown'; includeFrontmatter?: boolean }
interface Exporter<I, O> { export(input: I, options?: ExportOptions): O }
```

## 行为要求

- exporter 内部只处理已允许的元素和属性。
- 未知结构沿用当前 defined fallback，并写入诊断计数。
- 转义、空段、链接和图片的历史策略全部由测试锁定。
- exporter 不导入 `rules`、`find` 或 source adapter。

## 交付物与验收

- `LegacyMarkdownExporter` 及调用适配器。
- 现有 Markdown fixture 全量零 diff。
- exporter 单元测试覆盖 code、math、table、footnote、callout、image、链接和未知元素。
- 静态依赖检查证明 exporter 不依赖网页寻找和过滤模块。

## 风险

拆分会暴露当前 normalize 与 Markdown 互相依赖的隐式行为。发现此类行为时，先在兼容边界加入显式输入字段并记录迁移点，不在本 PRD 内把策略搬到 exporter 之外。
