# RFC-6101 Stories：独立新引擎硬分叉（历史边界记录）

父 RFC：[RFC-6101](../rfc/rfc-6101-hard-fork-new-engine.zh-CN.md)  | 顺序：A -> B -> C -> D

> 当前 pack 的公共入口切换记录仍有效，但其中关于 legacy source/runtime、stage adapter 和兼容材料已全部删除的完成描述不再代表现状。RFC-6201 接替内部收口；本文件只保留历史决策和验收证据。

本 Story pack 只处理硬分叉边界，不把旧兼容实现伪装成新能力。每个 Story 都必须完成代码、专属测试、共同回归和文档证据后才能接受。

## Story A：冻结新公共契约与 golden 基线

状态：`implemented`

交付：新 `read` / `exportDocument` API、new Profile schema/version、SourceDocument、exporter contract 和新 golden manifest。

测试：contract tests 覆盖新 API 成功/失败 union、旧输入拒绝、Profile/source/exporter 闭集、golden manifest 确定性。

完成条件：新 contract 不依赖 `DefuddleResponse`、legacy flavor 或旧 compatibility gate；新 golden 成为唯一验收基线。

独立验收（2026-09-23）：`tests/contract/hard-fork-contract.test.ts` 与 `tests/contract/hard-fork-golden.test.ts` 共 17 个用例通过；`npm run typecheck`、`npm run build`、类型/DOM/module-boundary/innerHTML 门禁、package exports/release smoke 通过；全量回归由执行 Agent 报告 172 文件 / 1407 测试通过，并由主 Agent 复跑 Story A 与 package/release 关键集合通过。

## Story B：删除旧公共入口与 response projection

状态：`implemented`

交付：删除 `Defuddle` default class、`compat`/`full` exports、旧 response translation、旧 option aliases 和 default-class package smoke。

测试：新 root/browser/node exports、类型消费、运行时入口、未知旧入口失败；公共 API 不再导出旧标识。

完成条件：生产代码和 package metadata 中旧公共入口零匹配，application 直接返回新结果 union。

独立验收（2026-09-23）：`tests/contract/hard-fork-public-entries.test.ts` 与更新后的 `tests/contract/package-exports.test.ts` 等 Story B 专项集合共 33 个用例通过；`npm run typecheck`、`npm run build`、构建目标/package smoke、release pipeline/drill、CLI/full-bundle 回归通过；全量 `npm test` 为 174 个测试文件 / 1419 个用例通过。已确认 root/browser/node/hardfork 仅暴露 hard-fork API，`compat`/`full` 入口和旧 default class/response projection 已从公共包面删除；exporter、legacy source runtime、compatibility gate、migration harness 留给 Story C/D。

## Story C：删除旧 exporter 与 Markdown 兼容基线

状态：`implemented`

交付：删除 legacy Markdown flavor、旧 Turndown bridge、209 baseline/report/allowlist 和旧 response mutation；保留新 Profile exporter registry。

测试：新 exporter golden、capability/degradation、sanitizer、invalid Profile rejection 和 Node/JSDOM 输出回归。

完成条件：没有测试或生产代码要求旧 Markdown 字节一致；新 golden 覆盖每个支持格式和显式 loss policy。

独立验收（2026-09-23）：删除 `legacy-markdown`/Turndown/209 baseline、report、allowlist 及 response mutation；保留并收窄五种新 Profile exporter。`npm test` 与 `npm run test:jsdom` 各 162 个测试文件 / 1294 个用例通过；`npm run typecheck`、`npm run build`、类型/行为/DOM/module-boundary/innerHTML 门禁、release pipeline/drill、metadata/pack smoke 全部通过。golden 迁移后的 release gate 已重新生成并验证确定性。

## Story D：删除旧 source/runtime、版本 gate 和迁移材料

状态：`superseded`

> 原 Story D 的“legacy source/runtime 已全部删除”目标已由 RFC-6201 重新定义；旧 dual-run/rollback/compatibility 材料的退役证据仍有效，但生产内部零 legacy 和测试 helper 清理不再由本 Story 声称完成。

交付：删除 `legacy-extractor-runtime`、旧 platform adapter modes、旧 Profile/handler/rule compatibility gates、RFC-4401 harness、rollback flags、dual-run diff 和旧 projection gate。

测试：新 SourceDocument adapter、API failure policy、handler/schema rejection、security/no-mutate、完整 package/release smoke；静态搜索确认旧 runtime 零可达。

独立验收（2026-09-24）：删除 `src/sources/legacy-extractor-runtime.ts`、旧 platform adapter/migration inventory、RFC-4401 harness、family switch/diff/manifest scripts、旧 compatibility report 与其 release step；生产路径当时改用中性 `extractor-runtime`/`extractor-adapter`，package/release exports 仅保留 `.`、`./browser`、`./node`、`./hardfork`。（后续事实：`extractor-runtime`→`extractor-runner`→`src/sources/execution.ts` 已于提交 7b26364 退役改名，`extractor-adapter.ts` 已于提交 dfe2ce6 删除，现由 RFC-6201 的 source contract 验收，此处仅保留历史证据。）`npm run typecheck`、`npm run build`、`npm test` 与 `npm run test:jsdom` 均为 149 个测试文件 / 1217 个用例通过；`lint:types`、`lint:behaviors`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`release:check`、离线 release drill 全部通过。静态搜索确认生产代码和测试不再引用旧 runtime、迁移 harness、rollback mode 或 compatibility gate。

完成条件：生产只剩新 source/orchestrator/profile/exporter 链；所有旧兼容材料有删除记录，P2/P3/P4/P5 规划状态完成审计。

## 统一回滚边界

硬分叉 Story 不提供运行时回滚到旧产品。单个 Story 失败时修复当前分支或停止发布；Git revert 仅用于开发诊断，不恢复旧公共 API 或长期双轨。
