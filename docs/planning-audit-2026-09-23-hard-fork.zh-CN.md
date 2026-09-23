# 硬分叉前全量规划审计（2026-09-23）

本审计在新增 P6.1 / RFC-6101 / Stories-6101 后执行，检查现有 PRD、RFC、Story 的状态是否有代码、测试和文档证据支撑。它区分“缺实现”“缺正式验收”“目标已被硬分叉废弃”和“本来就属于后续范围”，不把局部代码存在等同于规划完成。

## 总体结论

- PRD 索引共 16 项：9 项 `deferred`、5 项 `in-progress`、0 项 `planned`、2 项 `superseded`；原先的 P2.4 `accepted` 已因硬分叉目标改为历史 superseded。
- RFC 索引共 45 项：23 项 `deferred`、18 项 `in-progress`、1 项 `implemented`、0 项 `proposed`、3 项 `superseded`。`in-progress` 表示已有局部实现或验收记录，但仍需依赖闭合或 RFC-6101 重基线。
- Story 索引共 136 项：45 个 Story pack；既有 44 个 pack 固定 A/B/C，RFC-6101 额外拆为 A-D。22 个 pack 含实现/验收记录（16 个进行中、3 个已实现、3 个历史 superseded），23 个 pack 没有实现证据（RFC-6101 的 D 仍是 planned）。Story pack 不再各自重复一套可能漂移的总状态，统一继承本审计矩阵；单个 Story 的历史验收状态保留在正文中。

## PRD 审计

| PRD | 当前状态 | 未完成/变更原因 | 后续处理 |
| --- | --- | --- | --- |
| P2.1-P2.3 | `deferred` | input/context、orchestrator、export boundary 没有统一的父 PRD 验收记录；现有局部代码不能替代依赖闭环 | 重新核对 RFC-2101 至 RFC-2302；满足新契约后再接受，旧兼容部分按 RFC-6101 重定义 |
| P2.4 | `superseded` | 历史兼容接管已完成，但“保留 facade/旧行为”与硬分叉冲突 | RFC-6101 接管最终产品边界 |
| P3.1-P3.3 | `deferred` | 旧 P3 目标仍没有完整父级验收；Story A 已冻结硬分叉 Profile/export boundary，但不替代旧 P3 依赖链的正式收口 | 只补硬分叉仍需要的 Profile/diagnostics 能力，避免恢复旧兼容目标 |
| P4.1-P4.2 | `deferred` | source contract 与 handler lifecycle 的 Story pack 无完整实现证据 | 先补 source/handler contract 和安全验收 |
| P4.3 | `in-progress` | RFC-4301 至 RFC-4303 有实现记录，但父 PRD 未完成依赖验收和状态收口 | 区分代码完成与 PRD accepted，补父级验收 |
| P4.4 | `in-progress` | RFC-4402 至 RFC-4406 多数已有实现记录，但 family migration 的父级完成判定和文档状态未统一 | 删除旧 migration 目标前，按 RFC-6101 Story D 重新裁定保留/删除范围 |
| P5.1 | `superseded` | legacy Markdown compatibility 已实现，但硬分叉不再承诺旧输出 | RFC-6101 Story C 建立新 golden |
| P5.2 | `in-progress` | exporter 子 RFC 多数已有实现证据，但父级能力矩阵、产品范围和新 exporter contract 未按硬分叉重审 | 保留格式能力，废弃旧兼容约束，重新验收 |
| P5.3 | `in-progress` | package、API、version policy、release governance 的实现证据存在，但旧 compat/full 入口仍属于历史产品面 | 按 RFC-6101 Story B/D 重写 exports 和发布契约 |

## RFC 审计分组

### 已明确延期、尚未开始实现

RFC-2101 至 RFC-2302、RFC-3101 至 RFC-3303、RFC-4101 至 RFC-4103、RFC-4201 至 RFC-4203 当前为 `deferred`，对应 Story pack 也没有完整实现/验收记录。它们等待 RFC-6101 Story A/D 确定新契约后再实施；缺少的是契约实现、生产接线、专属测试和依赖回归。

### 进行中：有实现记录，但 RFC 状态尚未收口

RFC-4301 至 RFC-4303、RFC-4401 至 RFC-4404、RFC-4406，以及 RFC-5101、RFC-5201 至 RFC-5204、RFC-5301 至 RFC-5304 的 Story 文档包含实现和测试记录，但当前标记为 `in-progress`。原因是父 PRD 或依赖 RFC 尚未完成，或兼容目标需要按 RFC-6101 重基线。不能直接改成 `implemented`。

RFC-4405 是当前唯一仍可独立视为 `implemented` 的 RFC：它描述的脚注/callout 家族能力不依赖旧公共入口，但仍需在硬分叉 Story D 中确认新 source/exporter 边界。

### 已实现但被硬分叉改写或废弃

- RFC-2401：历史兼容接管已完成，但兼容 facade 和旧回滚目标不再是最终产品方向，标记 `superseded`。
- RFC-5102 / RFC-5103：legacy Markdown renderer 与 209 golden compatibility freeze 不再是硬分叉目标，标记 `superseded`。
- RFC-5101、RFC-5301、RFC-5302、RFC-5303：其中的 exporter、error、package 和版本治理基础可复用，但兼容旧入口/旧格式的条款必须按 RFC-6101 重审，不能原样继承。

### 仍可作为新产品基础的历史实现

RFC-4406、RFC-5201 至 RFC-5204、RFC-5304 的部分能力可以保留，但必须重新确认它们是否依赖 legacy flavor、compat exports 或旧版本 gate。保留代码不等于保留原兼容承诺。

## Story 审计

- RFC-2401 的 A/B/C 已完成历史接管，但整体 pack 现在被 RFC-6101 的硬分叉目标 supersede。
- `stories-2101` 至 `stories-2302`、`stories-3101` 至 `stories-3303`、`stories-4101` 至 `stories-4203`：`deferred`，大多只有规划内容，没有可核对的实现和独立验收证据。
- `stories-4301` 至 `stories-4303`、`stories-4401` 至 `stories-4404`、`stories-4406`、`stories-5101`、`stories-5201` 至 `stories-5204`、`stories-5301` 至 `stories-5304`：`in-progress`，有实现说明或测试记录，但缺父级收口或 RFC-6101 重基线。
- `stories-4405`：`implemented`，能力实现和专项验收记录齐全，待 Story D 做新边界复核。
- `stories-5102`、`stories-5103` 的历史兼容目标被废弃，但它们的实现记录必须保留为历史证据，不能删除；新工作转移到 RFC-6101 Story A/C。
- RFC-6101 Story A、B、C 已 `implemented`；Story D 仍为 `planned`。A/B/C 已分别冻结新契约、删除旧公共入口和旧 exporter/Markdown 基线，但不代表 legacy runtime、版本 gate 或迁移材料已删除。

## 未完成原因分类

1. **缺代码**：契约、生产接线或删除动作尚未实施。
2. **缺验收**：代码和局部测试存在，但缺 Story 专项测试、共同回归或父级证据。
3. **依赖未闭合**：子 RFC/Story 有实现记录，但父 PRD 或前置 RFC 仍未接受。
4. **目标被废弃**：P2.4、P5.1 及其部分子 RFC 的兼容目标被 RFC-6101 替代，不应继续补齐旧目标。
5. **范围尚未决定**：P5.2/P5.3 的格式、包入口、版本治理需要先决定哪些能力属于硬分叉产品。

## 审计结论

当前不能宣称“所有 PRD、RFC、Story 均完成”。可以确认的是：旧编排器接管阶段已经完成；硬分叉已进入实施阶段，Story A、B、C 完成，D 尚未完成。下一阶段从 RFC-6101 Story D 继续，并在每个 Story 完成后同步父 RFC、PRD 和本审计报告。
