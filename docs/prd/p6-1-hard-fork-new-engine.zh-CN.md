# P6.1 独立新引擎硬分叉与兼容债务清理

状态：`implemented`（2026-09-27 最终收口）  | 前置事实：公共硬分叉边界已切换  | 契约依赖：P3.1、P3.2、P3.3、P4.1、P4.2、P4.3、P4.4、P5.2、P5.3  | 类型：产品边界重置 / 破坏性架构迁移

子 RFC：[RFC-6101](../rfc/rfc-6101-hard-fork-new-engine.zh-CN.md)

## 背景

项目确认采用独立硬分叉：当前没有需要保护的下游用户，也不承诺继续兼容上游 Defuddle 的公共 API、旧 Markdown 字节输出、旧 extractor runtime、旧 Profile 或旧 package 入口。P2.4 的“保留 legacy facade 并保持旧行为”只描述历史迁移阶段，不再是最终产品目标。

本 PRD 不否定已有的提取算法、Profile、handler 和 exporter 设计；它废弃的是围绕历史消费者建立的兼容边界与迁移回滚材料。公共入口已经切换，但内部 legacy 编排迁移尚未完成，剩余范围由 [RFC-6201](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md) 收口。

## 目标

建立一个只面向新产品契约的运行时：

- 公共入口只暴露新 `read` / `exportDocument` API，不再承诺 `Defuddle` default class、`compat` 或 `full` 入口。
- Profile、source contract、exporter contract 使用新版本闭集；旧 Profile、旧 response、旧 ABI 不再被接受。
- 新 exporter 以新的 golden 和能力矩阵为准，不再以 209 个 legacy Markdown golden 作为验收基线。
- source 直接产出新 `SourceDocument`，删除 `legacy-extractor-runtime`、旧 platform adapter mode 和旧 extractor response 转换层。
- 删除旧版本兼容 gate、family migration harness、legacy/new rollback flag 以及仅为迁移保留的投影和回退。
- 生产路径中只保留新 orchestrator、new Profile、new source contract 和 new exporters。

## 非目标

- 不删除仍属于产品能力的正文定位、清理、安全、媒体、代码、数学、脚注和 callout 算法；它们必须迁移到新 contract。
- 不删除 sanitizer、输入校验、DOM ownership、错误边界和确定性测试；这些是新产品的质量约束，不是历史兼容层。
- 不忽略第三方许可证、归属和供应链义务；硬分叉只取消技术兼容承诺。
- 不在本 PRD 中实现浏览器扩展、picker、popup、storage 或订阅服务。

## 新产品边界

### 公共 API

新 API 以 `read(input, options)` 和 `exportDocument(profile, options)` 为唯一稳定入口。返回值使用新的结构化 success/lossy/failure union；旧 `DefuddleResponse` 不再是公共契约。

### Profile

新 Profile 使用新的 schema/version 闭集。旧 schema、缺失版本、旧引用形状和旧 handler ABI 均直接拒绝，不提供 backward-compatible coercion。

### Exporter

exporter 只接受新 `ValidatedDocumentProfile`。旧 `legacy-markdown` flavor、旧 `markdown` response mutation 和旧 Turndown 兼容路径删除；新 golden 由新 Profile 和 exporter contract 重新建立。

### Source

所有输入统一为新 `SourceDocument`。selector、HTML、同步内容和异步 API 可以继续作为能力来源，但必须通过新 source adapter 生成新 contract；不得再返回旧 `contentSelector`/`contentHtml` 结果让 application 层猜测。

## 最终完成证据（2026-09-27）

- `contract`：四大公共契约只有一份定义，旧输入 fail closed；Public API、Profile、Source、Exporter 专属 contract 全部通过。
- `runtime`：生产入口只连接 canonical source、五阶段和 Profile/exporter；Story C 最终模块边界 contract 随提交 `5f2c151` 通过，七个 terminal module 不回连 application session/ports/public/source/exporter/concrete DOM。
- `retirement`：旧入口、旧输出、旧 adapter、旧版本 gate、migration/rollback 材料均不可达并有 fail-closed contract；`tests/expected` 已删除；普通 release rollback drill 保留。
- `rebaseline`：hard-fork manifest/full-manifest（209 fixture × 5 = 1045 entry，845 success / 200 lossy，`failedFixtures=[]`）与 capability/degradation final summary 成为唯一验收基线。
- 独立验证：Node 全量 320/320 文件、2269/2269 tests；JSDOM 320/320 文件、2268 passed + 1 skipped（JSDOM 无法构造 12,000 层深树的测试环境能力边界，非产品回归）；typecheck、五项 lint、release:check、release:drill、git diff --check 全部通过。
- Out-of-scope residual：RFC-4201 resource channel ABI 与 LWN 日期时区属独立 residual，不阻塞本 PRD。

## 验收标准

> 以下是最终完成标准（均已满足，证据见上节“最终完成证据”）。
> 原“当前只满足公共入口和部分发布边界”的说明为历史快照（截至 2026-09-25）。

1. **新入口闭集**：root/browser/node 只暴露新 API；旧 `Defuddle`、`compat`、`full` 入口和 default class 不再出现在 exports map。
2. **新契约闭集**：旧 response/Profile/ABI 输入 fail-closed；新 schema、source、exporter contract 有独立 contract tests。
3. **旧输出基线退出**：legacy Markdown compatibility report、209 个旧 golden 和旧 flavor 分支不再作为生产验收依据；新 golden manifest 通过。
4. **旧 runtime 退出**：生产 `src` 不再导入 legacy extractor runtime、旧 platform adapter mode 或 legacy response projection。
5. **迁移材料退出**：RFC-4401 family harness、旧 rollback flag、legacy/new diff 和迁移期 projection gate 从仓库删除。
6. **质量约束保留**：输入校验、DOM ownership、sanitizer/XSS、确定性、错误模型和新 API regression 全部通过。
7. **文档闭环**：本 PRD、RFC-6101、Story A-D、旧兼容 PRD/RFC/Story 的 superseded 链接和全量规划审计报告一致。

## 完成判定

- `contract`：新 API、Profile、source、exporter 的闭集契约和拒绝旧输入的测试完成。
- `runtime`：生产入口只连接新 contract 和新 orchestrator，旧兼容 runtime 零可达。
- `retirement`：旧入口、旧输出、旧 adapter、旧版本 gate、迁移 harness 和 rollback material 删除完成。
- `rebaseline`：新 golden、性能基线、发布入口和文档已重新验收。

当前状态（历史快照，截至 2026-09-24，2026-09-25 补充核对；最终状态见顶部与“最终完成证据”节）：root/browser/node/hardfork 公共入口已完成硬分叉切换，类型、构建和全量回归通过；公共 `read`、CLI、ConversationExtractor 与 website worker/playground 已脱离 `src/defuddle.ts` facade 与 `DefuddleResponse` 消费，旧 compatibility/migration/legacy-new rollback 材料、application projection 和历史测试 helper 也已退役。source 执行边界已收口：`BaseExtractor`/`_base.ts` 已删除，全部 concrete extractor 直接实现 `SourceExtractor` 结构契约，`extractor-runner.ts` 已退役改名为 `src/sources/execution.ts`（7b26364），旧 `extractor-adapter.ts` 转换层已删除（dfe2ce6）。原文“P6.1 仍保持 `in-progress`……RFC-6201 的四个 Story 完成后，才能把 P6.1 标记为 `implemented`”为当时快照；2026-09-27 RFC-6201 Story A-D 已全部 `implemented`，P6.1 同步标记 `implemented`。

## 回滚策略

本 PRD 不提供运行时回滚到旧 Defuddle。若新 contract 验收失败，停止发布并修复当前分叉；不得恢复已经删除的旧入口作为长期方案。必要的临时恢复只能通过 Git 历史进行开发诊断，不属于产品能力。
