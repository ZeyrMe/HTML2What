# 硬分叉前全量规划审计（2026-09-23，历史快照）

> 历史快照：仅记录文件日期当时的状态，不能作为当前实现或下一步工作入口。当前状态见 [现役架构](architecture.zh-CN.md)。

> 本文件记录 2026-09-23 的历史状态，不是当前规划来源。当前状态请看 [2026-09-24 契约收口审计](planning-audit-2026-09-24-contract-closeout.zh-CN.md)。

本审计在新增 P6.1 / RFC-6101 / Stories-6101 后执行，检查现有 PRD、RFC、Story 的状态是否有代码、测试和文档证据支撑。它区分“缺实现”“缺正式验收”“目标已被硬分叉废弃”和“本来就属于后续范围”，不把局部代码存在等同于规划完成。

## 总体结论

- PRD 索引共 16 项：9 项 `deferred`、4 项 `in-progress`、0 项 `planned`、2 项 `superseded`、P6.1 一项 `implemented`；原先的 P2.4 `accepted` 已因硬分叉目标改为历史 superseded。
- RFC 索引共 45 项：23 项 `deferred`、15 项 `in-progress`、2 项 `implemented`（RFC-5304、RFC-6101）、0 项 `proposed`、5 项 `superseded`。`in-progress` 只表示仍有未闭合的非硬分叉依赖，不再包含已删除的兼容目标。
- Story 索引共 136 项：45 个 Story pack；RFC-6101 的 A-D 已全部完成。RFC-4401/4406/5303 的 pack 标记 `superseded`，其余未收口 pack 仍按依赖状态记录。

## PRD 审计

| PRD | 当前状态 | 未完成/变更原因 | 后续处理 |
| --- | --- | --- | --- |
| P2.1-P2.3 | `deferred` | input/context、orchestrator、export boundary 没有统一的父 PRD 验收记录；现有局部代码不能替代依赖闭环 | 重新核对 RFC-2101 至 RFC-2302；满足新契约后再接受，旧兼容部分按 RFC-6101 重定义 |
| P2.4 | `superseded` | 历史兼容接管已完成，但“保留 facade/旧行为”与硬分叉冲突 | RFC-6101 接管最终产品边界 |
| P3.1-P3.3 | `deferred` | 旧 P3 目标仍没有完整父级验收；Story A 已冻结硬分叉 Profile/export boundary，但不替代旧 P3 依赖链的正式收口 | 只补硬分叉仍需要的 Profile/diagnostics 能力，避免恢复旧兼容目标 |
| P4.1-P4.2 | `deferred` | source contract 与 handler lifecycle 的 Story pack 无完整实现证据 | 先补 source/handler contract 和安全验收 |
| P4.3 | `in-progress` | RFC-4301 至 RFC-4303 有实现记录，但父 PRD 未完成依赖验收和状态收口 | 区分代码完成与 PRD accepted，补父级验收 |
| P4.4 | `in-progress` | RFC-4402 至 RFC-4405 的能力仍需独立父级验收；RFC-4401/4406 的迁移目标已被硬分叉废弃 | 只对保留的 handler/source 能力补新契约验收，不恢复 migration harness |
| P5.1 | `superseded` | legacy Markdown compatibility 已实现，但硬分叉不再承诺旧输出 | RFC-6101 Story C 建立新 golden |
| P5.2 | `in-progress` | exporter 子 RFC 多数已有实现证据，但父级能力矩阵、产品范围和新 exporter contract 未按硬分叉重审 | 保留格式能力，废弃旧兼容约束，重新验收 |
| P5.3 | `in-progress` | package、API、release governance 已按新入口验收；旧 version compatibility policy 已 superseded，父 PRD 仍缺整体验收记录 | 继续补产品化父级证据，不恢复旧兼容入口或 gate |

## RFC 审计分组

### 已明确延期、尚未开始实现

RFC-2101 至 RFC-2302、RFC-3101 至 RFC-3303、RFC-4101 至 RFC-4103、RFC-4201 至 RFC-4203 当前为 `deferred`，对应 Story pack 也没有完整实现/验收记录。它们等待 RFC-6101 Story A/D 确定新契约后再实施；缺少的是契约实现、生产接线、专属测试和依赖回归。

### 进行中：有实现记录，但 RFC 状态尚未收口

RFC-4301 至 RFC-4303、RFC-4402 至 RFC-4405，以及 RFC-5101、RFC-5201 至 RFC-5204、RFC-5301 至 RFC-5302 的 Story 文档包含实现和测试记录，但当前标记为 `in-progress`。原因是父 PRD 或依赖 RFC 尚未完成，或能力尚未完成新契约重验收，不能直接改成 `implemented`。

RFC-4405 仍可独立视为 `implemented`：脚注/callout 能力不依赖旧公共入口；Story D 已确认其 source/exporter 边界。

### 已实现但被硬分叉改写或废弃

- RFC-2401：历史兼容接管已完成，但兼容 facade 和旧回滚目标不再是最终产品方向，标记 `superseded`。
- RFC-5102 / RFC-5103：legacy Markdown renderer 与 209 golden compatibility freeze 不再是硬分叉目标，标记 `superseded`。
- RFC-5101、RFC-5301、RFC-5302：其中的 exporter、error、package 基础可复用，但兼容旧入口/旧格式的条款已按 RFC-6101 重审；RFC-5303 的版本兼容目标已 superseded。

### 仍可作为新产品基础的历史实现

RFC-5201 至 RFC-5204、RFC-5304 的部分能力可以保留，但必须重新确认它们是否依赖 legacy flavor、compat exports 或旧版本 gate。保留代码不等于保留原兼容承诺；RFC-4406 的旧 adapter/migration 目标已删除。

## Story 审计

- RFC-2401 的 A/B/C 已完成历史接管，但整体 pack 现在被 RFC-6101 的硬分叉目标 supersede。
- `stories-2101` 至 `stories-2302`、`stories-3101` 至 `stories-3303`、`stories-4101` 至 `stories-4203`：`deferred`，大多只有规划内容，没有可核对的实现和独立验收证据。
- `stories-4301` 至 `stories-4303`、`stories-4402` 至 `stories-4405`、`stories-5101`、`stories-5201` 至 `stories-5204`、`stories-5301`、`stories-5302`、`stories-5304`：`in-progress`，有实现说明或测试记录，但缺父级收口或新契约重基线。
- `stories-4405`：`implemented`，能力实现和专项验收记录齐全，待 Story D 做新边界复核。
- `stories-4401`、`stories-4406`、`stories-5102`、`stories-5103` 的历史兼容/迁移目标被废弃；实现记录可保留为历史证据，但对应 harness、gate、report 和 rollback material 已删除。新工作转移到 RFC-6101 的新 contract/golden。
- RFC-6101 Story A、B、C、D 均为 `implemented`。D 已删除 legacy runtime、旧 platform modes、版本 gate、迁移 harness、rollback material，并完成 package/release 和文档审计。

## 未完成原因分类

1. **缺代码**：契约、生产接线或删除动作尚未实施。
2. **缺验收**：代码和局部测试存在，但缺 Story 专项测试、共同回归或父级证据。
3. **依赖未闭合**：子 RFC/Story 有实现记录，但父 PRD 或前置 RFC 仍未接受。
4. **目标被废弃**：P2.4、P5.1 及其部分子 RFC 的兼容目标被 RFC-6101 替代，不应继续补齐旧目标。
5. **范围尚未决定**：P5.2/P5.3 的格式、包入口、版本治理需要先决定哪些能力属于硬分叉产品。

## 审计结论

当前不能宣称“所有历史 PRD、RFC、Story 均完成”：deferred/in-progress 项仍缺各自父级验收或已不在产品范围。可以确认的是：RFC-6101 硬分叉及其 A-D 已完成；被 superseded 的兼容/迁移目标已明确废弃并有删除证据，后续只处理保留能力的独立新契约验收。
