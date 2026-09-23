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

当前进度：已建立 DOM-free `CanonicalExtractionResult` 闭集 union，并让 hard-fork `read` 通过 `extractCanonicalAsync` 消费；stage export、同步 extractor 和 async extractor 输出已改为进入独立的 `CanonicalStageExport`，retry policy 的事实输入已收口为 `CanonicalAttemptFacts`，同步 policy 已直接消费 canonical attempt，legacy projection 已集中到 application-owned `src/application/canonical-projection.ts`。`ExtractionSession.runAttempt()` 和 legacy facade 仍保留作为最终投影/历史路径，因此 session 的投影边界和旧 response assembly 尚未退役。

当前证据：`src/application/contracts/canonical-extraction.ts`、`src/application/contracts/extraction.ts`、`src/application/canonical-projection.ts`、`tests/contract/rfc-6201-canonical-extraction.test.ts`、`tests/contract/rfc-6201-attempt-facts.test.ts`、`tests/contract/rfc-6201-async-stage.test.ts`、`tests/contract/rfc-6201-sync-attempt.test.ts`；canonical/policy/stage/async/sync 定向 12/12，关键回归通过，全量回归 155 个测试文件 / 1238 个测试，typecheck 和 release checks 通过。该证据证明 retry policy 和同步/异步 extractor attempt 已脱离 legacy response assembly，但不代表 Story B 已完成。

## Story C：五阶段新 contract 接线

状态：`in-progress`

交付：`find -> recover -> filter -> normalize -> export` 传递明确阶段对象；最终 stage ports 不再包装 legacy DOM/response 算法。

当前进度：export port 已不再 import 或构造 `DefuddleResponse`，改为输出 `CanonicalStageExport`；其余阶段仍复用 legacy DOM 步骤，且 session 仍保留 projection，因此只完成边界子步骤。

当前证据：`tests/contract/rfc-6201-stage-export.test.ts`、`tests/debug.test.ts`、`tests/contract/hard-fork-golden.test.ts`；18/18 通过。完整 stage contract、observer/timing、failure propagation、Profile validation 和 exporter integration 仍待完成。

## Story D：legacy runtime、门禁和迁移材料退役

状态：`planned`

交付：删除旧 runtime adapter、兼容 gate、migration harness、rollback material 和旧 compatibility report；更新全部现役文档。

验收：静态可达性搜索、全量 typecheck/test、Node/JSDOM、CLI/Worker integration、package/release smoke 和文档链接检查。

## 统一完成条件

- 每个 Story 的专属测试和共同回归通过。
- RFC-6201 的四大 contract 在代码、测试和文档中只有一个定义。
- 旧兼容材料只保留为明确标记的历史文档，不再进入生产或 release gate。
