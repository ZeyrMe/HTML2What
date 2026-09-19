# RFC-3202 Stories：DOM 到 Profile canonicalizer

父 RFC：[RFC-3202](../rfc/rfc-3202-canonicalizer.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`standardizeContent`、`standardizeElements`、`stripUnwantedAttributes`、`markdown.ts` DOM 读取。目标边界：`src/stages/normalize/`；这是最后一道 DOM-facing 边界，只通过 DomAdapter 读取过滤后树，并只输出 `src/profile/` 类型。

## Story A：建立 visitor 骨架与 text/paragraph

交付：实现 block/inline context visitor、text 合并和 paragraph 输出，接入 validator；未知节点暂委托显式 callback。

测试：新增 `tests/contract/canonicalizer-basic.test.ts`，双 DOM 覆盖文本、空白、段落、非法嵌套和相同语义同 Profile。

验收：不读取 URL/rules/exporter。

## Story B：迁移结构节点

交付：加入 heading、blockquote、list、table、figure、link/image 的 canonicalization；复用 `content-boundary.ts` 不参与正文再定位。

测试：新增 `tests/contract/canonicalizer-structure.test.ts`，覆盖嵌套列表、ragged table、figure caption、相对资源引用。

验收：输出通过 validator，原有 Markdown 仍由兼容路径生成。

## Story C：迁移稳定语义字段

交付：把 code language、latex、footnote、callout 从保护证据映射到 Profile 字段，映射完成后不保留 class/id/data-*。

测试：新增 `tests/contract/canonicalizer-semantics.test.ts`，复用 math/code/footnote/callout fixture 子集并断言 Profile golden。

验收：Profile 中没有任意 DOM attributes；双后端结果一致。
