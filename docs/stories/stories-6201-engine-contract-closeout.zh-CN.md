# RFC-6201 Stories：新引擎四大契约收口与 legacy 编排迁移

父 RFC：[RFC-6201](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md)  | 顺序：A -> B -> C -> D

本 Story pack 只处理当前硬分叉的内部收口，不恢复任何历史兼容目标。每个 Story 必须有专属测试、共同回归和文档证据。

## Story A：冻结四大 contract 与新 golden

状态：`implemented`

交付：Public API、Profile、SourceDocument、Exporter contract 定稿；旧输入拒绝；新 golden manifest。

验收：contract tests 覆盖 success/lossy/failure union、schema/version、source failure、capability/degradation 和 deterministic golden。

完成证据：`tests/contract/rfc-6201-contract.test.ts`、`tests/contract/hard-fork-contract.test.ts`、`tests/contract/hard-fork-golden.test.ts`；定向验收 27/27，全量回归 150 个测试文件 / 1227 个测试，`npm run typecheck`、`npm run release:check`、`npm run release:drill` 均通过。

## Story B：canonical IR 与 ExtractionSession 迁移

状态：`in-progress`

交付：source/extractor 只返回 canonical IR；移除 `DefuddleResponse` assembly；保留基础设施 lifecycle；重试改为显式 policy。

验收：source/session contract、no-mutate、cancellation、diagnostics、attempt policy 和旧 response 零生产引用。

当前进度：已建立 DOM-free `CanonicalExtractionResult` 闭集 union，并让 hard-fork `read` 通过 `extractCanonicalAsync` 消费；legacy-to-canonical projection 目前仍是明确的单点过渡实现，`ExtractionSession`、retry 和 legacy facade 尚未退役。

当前证据：`src/application/contracts/canonical-extraction.ts`、`tests/contract/rfc-6201-canonical-extraction.test.ts`；canonical 定向 3/3、关键回归 34/34、全量回归 151 个测试文件 / 1230 个测试，typecheck 和 release checks 通过。

## Story C：五阶段新 contract 接线

状态：`planned`

交付：`find -> recover -> filter -> normalize -> export` 传递明确阶段对象；stage ports 不再包装 legacy DOM/response 算法。

验收：stage contract、observer/timing、failure propagation、Profile validation 和 exporter integration tests。

## Story D：legacy runtime、门禁和迁移材料退役

状态：`planned`

交付：删除旧 runtime adapter、兼容 gate、migration harness、rollback material 和旧 compatibility report；更新全部现役文档。

验收：静态可达性搜索、全量 typecheck/test、Node/JSDOM、CLI/Worker integration、package/release smoke 和文档链接检查。

## 统一完成条件

- 每个 Story 的专属测试和共同回归通过。
- RFC-6201 的四大 contract 在代码、测试和文档中只有一个定义。
- 旧兼容材料只保留为明确标记的历史文档，不再进入生产或 release gate。
