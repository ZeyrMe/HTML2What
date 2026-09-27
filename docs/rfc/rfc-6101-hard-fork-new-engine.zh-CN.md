# RFC-6101：独立新引擎硬分叉与兼容层删除

状态：`implemented`（2026-09-27 RFC-6201 最终收口）  | 父 PRD：[P6.1](../prd/p6-1-hard-fork-new-engine.zh-CN.md)  | 替代：P2.4 / RFC-2401 的兼容目标、P5.1 / RFC-5102 / RFC-5103 的 legacy Markdown 目标  | 内部收口：[RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)

Story 拆分：[A-D 与测试计划](../stories/stories-6101-hard-fork-new-engine.zh-CN.md)

当前进度（历史快照，时点为 RFC-6201 收口之前）：公共入口切换和部分旧兼容材料删除已完成。此前 Story C/D 中“legacy source/runtime 已从生产可达路径删除”的结论与当时源码不一致，相关内部迁移范围转由 RFC-6201 重新定义和验收。本 RFC 保留为硬分叉公共边界的历史决策记录，不再作为内部零 legacy 的完成证明。

## 2026-09-27 收口后的当前状态

- 公共边界：`read` + `exportDocument`（`.` / `./browser` / `./node` / `./hardfork` 导出）已成为唯一公共入口；本 RFC 删除决策表中的旧入口、旧 response projection、legacy Markdown baseline 与 backward gates 均已落地。
- runtime 收口与 retirement：RFC-6201 Story A-D 已完成（最终收口提交 `5f2c151`），Node/JSDOM 全量回归与 package smoke 构成最终证据；`in-progress` 表述自此仅对历史时点成立。
- rebaseline：新 Profile/exporter golden 基线由 RFC-6201 重新验收，不再受 legacy Markdown 目标约束。
- out-of-scope residual：RFC-4201（LWN 专项）不在本 RFC 或 RFC-6201 收口范围内，作为独立残余项保留。

## 决策摘要

本项目采用硬分叉，不再为历史用户、上游 Defuddle 或旧包格式提供技术兼容。新引擎以新公共 API、new Profile、new SourceDocument 和 new exporter contract 为唯一运行时边界。旧入口和旧输出不是 fallback，而是删除对象。

## 新运行时拓扑

```text
root/browser/node public adapters
  -> read(input, options)
  -> ProcessingContext + SourceDocument
  -> unique five-stage orchestrator
  -> ValidatedDocumentProfile
  -> exportDocument(profile, options)
```

禁止出现：

- `Defuddle` facade 重新翻译旧 response；
- `compat` / `full` default class；
- application 层消费 `contentSelector`/`contentHtml` 结果；
- legacy extractor runtime 或 legacy/new mode；
- exporter 接受旧 Profile 或通过兼容 coercion 修复输入；
- 运行时 rollback 到 legacy path。

## 契约决策

### Public API

`read` 负责字符串或标准 Document 到新 Profile 的读取；`exportDocument` 负责 Profile 到格式输出。错误使用稳定结构化 union，编程错误才抛出。旧 `DefuddleResponse`、default class 和 compat exports 不属于新 API。

### Profile

新 Profile 使用新的主版本和闭集节点/引用/资源模型。validator 在最外层拒绝旧 schema、旧 ABI、缺失版本和未知字段；不提供旧格式的字段映射或容错转换。

### Exporter

exporter 输入是 opaque `ValidatedDocumentProfile`，输出为 success/lossy/failure。格式由新 registry 决定；legacy Markdown flavor、旧 Turndown bridge、response mutation 和旧 compatibility report 删除。新 golden 只验证新 contract 的确定性和声明能力。

### Source contract

source adapter 只能返回新 `SourceDocument` 或结构化 failure。selector、HTML、sync-content、async-api 是 adapter 内部来源类型，不是 application response 类型。API 失败必须按新 source failure policy 处理，不能回退到旧 extractor pipeline。

## 删除决策

| 删除对象 | 原因 | 替代物 |
| --- | --- | --- |
| `Defuddle` / `compat` / `full` | 无用户兼容义务 | 新 public adapters |
| `DefuddleResponse` projection | 旧结果形状不再是契约 | `ReadResult` / `ExportResult` |
| legacy Markdown flavor 与 209 baseline | 旧输出不再是目标 | 新 exporter golden |
| `legacy-extractor-runtime` 与旧 platform modes | 旧 extractor ABI/回退边界 | 新 `SourceDocument` adapters |
| Profile/handler/rule backward gates | 不读取旧外部包 | 新 schema/ABI validator |
| RFC-4401 harness、rollback flags、dual-run diff | 无长期双轨需求 | 新 contract/regression tests |

## 保留决策

sanitizer、DOM ownership、输入校验、结构化错误、确定性、性能和安全测试全部保留；它们约束新产品质量，不承担历史兼容职责。算法实现可以迁移，但必须通过新边界重新验收。

## 验收与依赖

- Story A 先冻结新 API、Profile、SourceDocument、exporter contract 和新 golden schema。
- Story B 删除旧公共入口和 response projection。
- Story C 删除旧 exporter、legacy Markdown baseline 和 compatibility report。
- Story D 的最终内部 runtime 收口由 RFC-6201 接替；RFC-6101 当前只证明硬分叉公共边界和历史兼容目标的废弃，不证明生产内部已经零 legacy。

每个 Story 必须有专属测试；最终必须通过 typecheck、build、Node/JSDOM 回归、新 golden、sanitizer、no-mutate 和 package smoke。未完成的前置 PRD/RFC 不得被本 RFC 偷偷标记为完成。
