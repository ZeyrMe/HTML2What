# RFC-4101 Stories：SourceDocument 中立表示

父 RFC：[RFC-4101](../rfc/rfc-4101-source-document-contract.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`extractor-registry.ts`、`BaseExtractor`、`Defuddle.buildExtractorResponse`。目标边界：`src/sources/contracts.ts` 不认识具体 extractor 或 exporter。

## Story A：定义 SourceDocument 与所有权

交付：定义 source kind、effective URL、completeness、missing reasons、provenance 和 owned `DomDocument`。

测试：新增 `tests/unit/source-document.test.ts`，覆盖完整/部分/未知、非法所有权与序列化 summary。

验收：不能携带 Markdown 或 Profile 冒充 source。

## Story B：实现默认 DOM source adapter

交付：将入口 working document 包装成 SourceDocument，继承 context URL/provenance，不执行网络。

测试：新增 `tests/contract/dom-source-adapter.test.ts`，双 DOM 覆盖所有权、URL、metadata 与无全局访问。

验收：默认路径 fixture 零 diff。

## Story C：实现 legacy extractor source adapter

交付：把 `ExtractorResult.contentHtml/contentSelector` 映射到 SourceDocument，安全 parse 并记录 completeness；不再直接 build final response。

测试：新增 `tests/contract/legacy-extractor-source.test.ts`，覆盖两种输出、空/恶意 HTML，并运行 extractor XSS/attributes 测试。

验收：adapter 不调用 Markdown 或跳过 Profile validator。

