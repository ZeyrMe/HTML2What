# RFC-4404 Stories：图片与媒体语义家族

父 RFC：[RFC-4404](../rfc/rfc-4404-media-family.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`elements/images.ts`、`_resolveNoscriptImages`、`_getLargestImageSrc`、dedup、small-images removal。目标边界：`src/handlers/media/`；过滤策略仍在 filter。

## Story A：实现 media candidate 与 URL policy

交付：从 src/data-*/srcset/picture/noscript 建 typed candidates，解析相对 URL、拒绝危险 scheme、记录 provenance。

测试：新增 `tests/contract/media-candidates.test.ts`，覆盖现有 lazy/srcset fixtures、descriptor、base URL 和恶意 URL。

验收：candidate reader 不修改 DOM。

## Story B：实现 media recover handler

交付：按确定策略选择/保留资源，恢复 noscript/lazy 内容并防重入；tracking/small 判定不在本 handler。

测试：新增 `tests/contract/media-handler.test.ts`，覆盖 picture、noscript、placeholder、重复执行和输入 DOM 不变。

验收：结果进入 Resource registry。

## Story C：迁移 figure/dedup 并冻结 Profile

交付：把 figure/caption 和资源去重迁移到 canonicalizer/resource 层，切换媒体家族。

测试：运行 `elements--lazy-image`、srcset、image-dedup、issues 221/227/286、media-removal 与 no-mutate tests。

验收：small image removal 仍是独立 filter，不与恢复耦合。

