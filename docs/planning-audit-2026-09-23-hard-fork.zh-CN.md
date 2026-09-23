# 硬分叉前全量规划审计（2026-09-23）

本审计在新增 P6.1 / RFC-6101 / Stories-6101 后执行，检查现有 PRD、RFC、Story 的状态是否有代码、测试和文档证据支撑。它区分“缺实现”“缺正式验收”“目标已被硬分叉废弃”和“本来就属于后续范围”，不把局部代码存在等同于规划完成。

## 总体结论

- PRD 索引共 16 项：12 项 `planned`、2 项 `in-progress`、2 项 `superseded`；原先的 P2.4 `accepted` 已因硬分叉目标改为历史 superseded。
- RFC 索引共 45 项：11 项 `implemented`、31 项 `proposed`、3 项 `superseded`。其中部分 `proposed` RFC 的 Story 文档已有实现记录，但缺少 RFC 正式状态收口，属于文档/验收漂移。
- Story 索引共 136 项：45 个 Story pack；既有 44 个 pack 固定 A/B/C，RFC-6101 额外拆为 A-D。当前只有历史 RFC-2401 明确写出 A/B/C `accepted`，另有 23 个 pack 含实现/验收记录，21 个 pack 没有实现证据；硬分叉 pack 全部仍为 `planned`。Story 状态格式不统一，本身就是收口缺口。

## PRD 审计

| PRD | 当前状态 | 未完成/变更原因 | 后续处理 |
| --- | --- | --- | --- |
| P2.1-P2.3 | `planned` | input/context、orchestrator、export boundary 没有统一的父 PRD 验收记录；现有局部代码不能替代依赖闭环 | 重新核对 RFC-2101 至 RFC-2302；满足新契约后再接受，旧兼容部分按 RFC-6101 重定义 |
| P2.4 | `superseded` | 历史兼容接管已完成，但“保留 facade/旧行为”与硬分叉冲突 | RFC-6101 接管最终产品边界 |
| P3.1-P3.3 | `planned` | Story pack 没有完整实现/独立验收记录，Profile、canonicalization、diagnostics 依赖链未正式闭合 | 先完成新 Profile/diagnostics contract，再由 RFC-6101 Story A 重新冻结 |
| P4.1-P4.2 | `planned` | source contract 与 handler lifecycle 的 Story pack 无完整实现证据 | 先补 source/handler contract 和安全验收 |
| P4.3 | `planned` | RFC-4301 至 RFC-4303 有实现记录，但父 PRD 未完成依赖验收和状态收口 | 区分代码完成与 PRD accepted，补父级验收 |
| P4.4 | `planned` | RFC-4402 至 RFC-4406 多数已有实现记录，但 family migration 的父级完成判定和文档状态未统一 | 删除旧 migration 目标前，按 RFC-6101 Story D 重新裁定保留/删除范围 |
| P5.1 | `superseded` | legacy Markdown compatibility 已实现，但硬分叉不再承诺旧输出 | RFC-6101 Story C 建立新 golden |
| P5.2 | `in-progress` | exporter 子 RFC 多数已有实现证据，但父级能力矩阵、产品范围和新 exporter contract 未按硬分叉重审 | 保留格式能力，废弃旧兼容约束，重新验收 |
| P5.3 | `in-progress` | package、API、version policy、release governance 的实现证据存在，但旧 compat/full 入口仍属于历史产品面 | 按 RFC-6101 Story B/D 重写 exports 和发布契约 |

## RFC 审计分组

### 尚未完成实现或缺少专属证据

RFC-2101 至 RFC-2302、RFC-3101 至 RFC-3303、RFC-4101 至 RFC-4103、RFC-4201 至 RFC-4203、RFC-4401 至 RFC-4404 当前为 `proposed`，对应 Story pack 也没有完整实现/验收记录。缺少的不是一句状态，而是契约实现、生产接线、专属测试、依赖回归或正式验收证据。

### 有实现记录，但 RFC 状态尚未收口

RFC-4301 至 RFC-4303、RFC-4401 至 RFC-4404、RFC-4405、以及部分 P5 RFC 的 Story 文档包含实现和测试记录，但 RFC 仍为 `proposed`。原因是父 PRD 或依赖 RFC 尚未完成，或者“实现记录”没有转化为完整的 RFC accepted/implemented 证据。不能直接改成 `implemented`。

### 已实现但被硬分叉改写或废弃

- RFC-2401：历史兼容接管已完成，但兼容 facade 和旧回滚目标不再是最终产品方向，标记 `superseded`。
- RFC-5102 / RFC-5103：legacy Markdown renderer 与 209 golden compatibility freeze 不再是硬分叉目标，标记 `superseded`。
- RFC-5101、RFC-5301、RFC-5302、RFC-5303：其中的 exporter、error、package 和版本治理基础可复用，但兼容旧入口/旧格式的条款必须按 RFC-6101 重审，不能原样继承。

### 仍可作为新产品基础的已实现 RFC

RFC-4406、RFC-5201 至 RFC-5204、RFC-5304 的部分能力可以保留，但必须重新确认它们是否依赖 legacy flavor、compat exports 或旧版本 gate。保留代码不等于保留原兼容承诺。

## Story 审计

- RFC-2401 的 A/B/C 已完成历史接管，但整体 pack 现在被 RFC-6101 的硬分叉目标 supersede。
- `stories-4301` 至 `stories-4406`、`stories-5101` 至 `stories-5304` 的若干文件有实现说明和测试记录；缺少统一的 `accepted` 状态、父 PRD 收口和硬分叉影响评估。
- `stories-2101` 至 `stories-3303`、`stories-4101` 至 `stories-4203` 大多只有规划内容，没有可核对的实现和独立验收证据，因此不能标记完成。
- `stories-5102`、`stories-5103` 的历史兼容目标被废弃，但它们的实现记录必须保留为历史证据，不能删除；新工作转移到 RFC-6101 Story A/C。
- RFC-6101 新增 Story A-D，当前全部 `planned`，因为本次任务只建立硬分叉规划，没有执行破坏性代码删除。

## 未完成原因分类

1. **缺代码**：契约、生产接线或删除动作尚未实施。
2. **缺验收**：代码和局部测试存在，但缺 Story 专项测试、共同回归或父级证据。
3. **依赖未闭合**：子 RFC/Story 有实现记录，但父 PRD 或前置 RFC 仍未接受。
4. **目标被废弃**：P2.4、P5.1 及其部分子 RFC 的兼容目标被 RFC-6101 替代，不应继续补齐旧目标。
5. **范围尚未决定**：P5.2/P5.3 的格式、包入口、版本治理需要先决定哪些能力属于硬分叉产品。

## 审计结论

当前不能宣称“所有 PRD、RFC、Story 均完成”。可以确认的是：旧编排器接管阶段已经完成；硬分叉本身仍处于规划阶段。下一阶段应执行 RFC-6101 Story A-D，并在每个 Story 完成后同步父 RFC、PRD 和本审计报告。
