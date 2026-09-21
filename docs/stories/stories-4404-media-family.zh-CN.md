# RFC-4404 Stories：图片与媒体语义家族

父 RFC：[RFC-4404](../rfc/rfc-4404-media-family.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`elements/images.ts`、`_resolveNoscriptImages`、`_getLargestImageSrc`、dedup、small-images removal。目标边界：`src/handlers/media/`；过滤策略仍在 filter。

## Story A：实现 media candidate 与 URL policy

交付：从 src/data-*/srcset/picture/noscript 建 typed candidates，解析相对 URL、拒绝危险 scheme、记录 provenance。

测试：新增 `tests/contract/media-candidates.test.ts`，覆盖现有 lazy/srcset fixtures、descriptor、base URL 和恶意 URL。

验收：candidate reader 不修改 DOM。

### Story A 实现说明（已实现）

- 新增 `src/handlers/media/evidence-contracts.ts` 与 `evidence-reader.ts`，定义 verified `src`/`data-*`、`srcset`、`picture/source`、poster、noscript 来源闭集、稳定优先级、descriptor、拒绝记录和 provenance。
- URL 解析通过注入的 `MediaUrlResolverPort` 基于 source effective URL 完成；复用 RFC-3203 policy 拒绝 `javascript`、`vbscript`、`blob`、`file` 和非图片 `data:`，允许 `data:image/*` placeholder；无解析端口时相对 URL 保留为 `relative-unresolved`，不猜测。
- reader 仅消费 RFC-4201 `DomElement` 快照，固定节点/候选/srcset/noscript 文本预算并 fail-closed；重复 URL 只上报给后续 resource registry，不在 Story A 去重或修改 DOM。未进入 runtime public API。

### Story A 独立验收（已通过）

- `tests/contract/media-candidates.test.ts`：23/23 通过，覆盖 8 个现有 media fixture、lazy/picture/srcset/noscript、相对 URL、恶意 scheme、placeholder、重复读取、provenance、预算和 public API 边界。
- `npm test`：122 文件、1069 用例通过；`npm run test:jsdom`：122 文件、1069 用例通过。
- `npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`git diff --check` 通过。

## Story B：实现 media recover handler

交付：按确定策略选择/保留资源，恢复 noscript/lazy 内容并防重入；tracking/small 判定不在本 handler。

测试：新增 `tests/contract/media-handler.test.ts`，覆盖 picture、noscript、placeholder、重复执行和输入 DOM 不变。

验收：结果进入 Resource registry。

## Story C：迁移 figure/dedup 并冻结 Profile

交付：把 figure/caption 和资源去重迁移到 canonicalizer/resource 层，切换媒体家族。

测试：运行 `elements--lazy-image`、srcset、image-dedup、issues 221/227/286、media-removal 与 no-mutate tests。

验收：small image removal 仍是独立 filter，不与恢复耦合。
