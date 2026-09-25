# 硬分叉边界、输入输出与文档收口审计（2026-09-26）

> 本文件是当前唯一现役规划快照。它取代 2026-09-24 契约收口审计作为状态来源；2026-09-23/24 文件保留为历史记录，不再单独授权新的实现批次。
>
> 本轮范围是文档收口和边界复核，不把局部代码迁移扩大解释为父级完成。当前执行主线仍是 P6.1 -> RFC-6101 -> RFC-6201；RFC-6301 只负责治理性文档证据。

## 1. 现役结论

| 对象 | 当前状态 | 结论 |
|---|---|---|
| P6.1 独立硬分叉 | `in-progress` | 公共包面已硬分叉；内部 legacy 编排、算法本体和最终新基线仍未收口 |
| RFC-6101 硬分叉边界 | `in-progress` | Story A-D 的公共边界/删除证据有效，但父级完成还依赖 RFC-6201 |
| RFC-6201 四大契约收口 | `in-progress` | Story A 已验收；B/C/D 仍有明确未完成项 |
| RFC-6301 文档漂移治理 | `implemented`（治理证据） | 只表示索引、状态矩阵、链接和交接快照已同步，不产生运行时代码 |
| RFC-5304 发布治理 | `implemented` | 继续适用于新硬分叉发布和正常 rollback drill |
| P2.4/P5.1 及其兼容 RFC | `superseded` | 旧 facade、旧 Markdown 字节兼容和兼容 gate 不再是产品目标 |
| 其他未废弃旧条目 | `deferred` 或 `merge` | 保留历史设计/局部实现，待 RFC-6201 完成后按新 contract 重新验收，不再独立开线 |

### 1.1 代码与验证事实

- 公共 exports 只有 `.`, `./browser`, `./node`, `./hardfork`；稳定动词为 `read` 和 `exportDocument`。
- 生产路径不再依赖 `Defuddle` facade、`compat`/`full` 入口、旧 extractor base/adapter、migration harness 或 legacy/new rollback material；但 CLI/website 仍消费 `src/public/*`，与 package exports 指向的 `src/hard-fork/*` 存在双公共层漂移，不能宣称 runtime 已统一。
- 五阶段顺序仍为 `find -> recover -> filter -> normalize -> export`；当前若干阶段仍由 legacy DOM 算法通过新边界接线，不能称为完整新引擎。
- media carrier local-walk 批次已由主 Agent 在 Node/JSDOM 双环境独立验收：4 个相关文件、17 个测试通过，并已提交 `9b14684`。
- 当前 Node 全量回归基线以本轮命令输出为准；新增 media carrier contract 后应为约 `262 个测试文件 / 2051 个测试`，最终数字必须以命令实际输出覆盖本句。
- `npm run test:jsdom` 仍有 9 个既有失败（input-preparation 属性大小写、sanitize unsafe-root、scoring 阈值、两条 fixture、remove-empty-elements 两项、remove-empty-lines 两项）；这些是 pending，不得写成双后端全绿。

## 2. 四大核心 contract

RFC-6201 的四个公共核心是唯一的产品边界；旧 PRD/RFC 的有效设计只能归并到这四类，不再创建平行 contract。

| 核心 | 输入 | 输出 | 可扩展区域 | 基础设施管线 | 当前缺口 |
|---|---|---|---|---|---|
| Public API | HTML 字符串或标准 DOM `Document`、URL、当前闭集 options（`url`、`diagnostics`、`parseHtml`） | `ReadResult` success/lossy/failure；`ExportResult` success/lossy/failure | Node/browser adapter、CLI 适配 | 输入校验、clone/ownership、错误映射、确定性 | CLI/website 尚未统一到 package exports 的 hard-fork 模块；公共 API 当前不承诺 `signal`/cancellation |
| Profile | canonical stage export、metadata、content、resources、diagnostics、provenance | `ValidatedDocumentProfile` | Profile behavior、节点类型、资源和引用 | schema validator、版本闭集、sanitization、诊断聚合 | subscript/superscript fixture、behavior matrix、capability report；其余 canonical golden 仍在重基线 |
| Source | `SourceDocument`、selector/source adapter、可选注入 fetch | `SourceDocument` / `SourceExtractorOutput` | platform extractor、selector、API/DOM source adapter、规则包数据 | adapter selection、网络隔离、缓存、超时、fail-closed | retry/fallback policy contract、部分 source/async 语义仍需最终收口 |
| Exporter | 仅 `ValidatedDocumentProfile` 和 exporter options | CommonMark/GFM/Obsidian/HTML/Plain Text | 新格式、能力矩阵、显式 lossy degradation | exporter validation、序列化、能力报告、golden manifest | legacy fixture/intermediate golden 全量迁移尚未完成 |

四大核心之外的内容均不得成为新的中间真相：DOM 只能停留在 source/stage adapter，Markdown 只能是 exporter 输出，规则包只能引用已发布 handler，诊断/计时/取消属于基础设施而非业务扩展。

## 3. 外部输入、外部输出与内部管线

### 3.1 外部输入

| 输入 | 入口 | 归属 | 约束 |
|---|---|---|---|
| HTML 文本 | `read`、CLI stdin/file/HTTP | Public API -> input adapter | 解析失败返回结构化 failure；不修改调用方 DOM |
| 标准 DOM `Document` | `read`、browser adapter | Public API -> input adapter | clone 后才进入管线；所有权必须显式 |
| URL / base URL | `read` options、`Document.URL`、`<base>` | Source contract | 规范化、相对地址解析、缺失时 fail-closed |
| platform/API source | source adapter、注入 fetch | Source contract | 网络可注入、可测试、可取消；不得由 exporter 读取 |
| rule package / user selector | loader、显式 content selector、用户记忆 | Source/handler/rule adapter | decode -> compile -> link；远程内容是数据，不是代码 |
| runtime options | profile/exporter options、诊断/调试/取消 | Public API / infrastructure | 闭集校验；未知选项不能隐式改变阶段语义 |

### 3.2 外部输出

| 输出 | 消费者 | 归属 | 约束 |
|---|---|---|---|
| `ReadResult` | NPM、CLI、website、调用方 | Public API | 只暴露 canonical result union；宿主必须消费与 package exports 相同的 hard-fork 模块 |
| `ValidatedDocumentProfile` | exporter、下游应用 | Profile | 必须通过 validator；包含 diagnostics/provenance/resource registry |
| 格式文本 | CLI、NPM 调用方、website | Exporter | 由 exporter capability 决定 loss policy，不承诺旧字节相等 |
| diagnostics/provenance | 调试、审计、质量工具 | Infrastructure | 可选投影，不改变正文语义 |
| release/package artifacts | npm/CI/维护者 | Release governance | 只验证新 exports、golden、smoke 和正常 rollback drill |

### 3.3 内部基础设施管线

```text
input adapter / SourceDocument
  -> find（定位边界）
  -> recover（抢救脆弱语义）
  -> filter（删除非内容）
  -> normalize（闭集化为 Profile）
  -> export（Profile -> 目标格式）
```

基础设施横切所有阶段：DOM port/adapter、clone/ownership、handler registry、rule compiler/index、validator、diagnostics/provenance、clock/timing、cancellation、错误映射、缓存和 release smoke。它们不能被某个站点 extractor 或 exporter 私有化。

### 3.4 可增减扩展区域

- Source adapter 和 platform extractor；只能生成 SourceDocument/SourceExtractorOutput。
- Recover handler、normalize behavior、声明式规则包；规则只能引用已注册 handler。
- Profile behavior、resource/reference 类型和 exporter capability；必须同时更新 validator、行为矩阵、golden 和降级说明。
- Exporter 格式；只能消费 ValidatedDocumentProfile，不能回读网页 DOM 或 source/rule。

## 4. 未完成项及原因

| 事项 | 状态 | 原因 | 当前处理 |
|---|---|---|---|
| ExtractionSession retry/fallback policy | pending | session 已拆 helper，但隐式 attempt/retry 语义尚未形成 DOM-free policy contract | RFC-6201 Story B |
| recover 其余 legacy 算法 | pending | 边界已迁移的 family 仍有算法本体/全树扫描未逐项替换 | RFC-6201 Story C，按 bounded context 分批 |
| normalize 其余算法本体 | pending | 许多函数已 stage-owned，但仍是原 legacy 算法 | RFC-6201 Story C，逐项 contract 后替换 |
| source retry/async/fallback contract | pending | concrete extractor 多数已结构迁移，最终触发/接受矩阵尚未闭合 | RFC-6201 Story B |
| legacy fixture/intermediate golden | pending | 旧 expected 不能直接当硬分叉基线，需新 Profile/exporter manifest | RFC-6201 Story D |
| subscript/superscript | pending | 代码路径存在，但缺 fixture、行为矩阵和 capability report | RFC-6201 Story D |
| JSDOM 全量 9 项失败 | pending | 跨 DOM 后端既有偏差，尚未定位并独立验收 | 单独缺陷批次；未完成前不能宣称双后端全绿 |
| P2/P3/P4/P5 历史条目 | deferred/merge | 不是缺代码这么简单，而是父级 contract 已被硬分叉重新定义 | 不补旧验收；RFC-6201 完成后按能力重新验收 |
| P2.4/P5.1 兼容目标 | superseded | 与无上游用户的硬分叉产品边界冲突 | 只保留历史证据和替代链接 |
| Public API 双轨 | pending | package exports 指向 `src/hard-fork/*`，CLI/website 仍指向 `src/public/*`，`useAsync` legacy 选项仍可达 | RFC-6201 Story B 首要收口；统一宿主入口后才可关闭 runtime 判定 |

## 5. 完成顺序与终止条件

1. 先完成 Story B：统一 CLI/website 与 package exports 的 hard-fork 公共入口，明确 `useAsync` 退役或显式 source policy，再清除最后的 application legacy 语义。
2. 再完成 Story C：把剩余 recover/normalize 算法逐个迁入新 bounded context，并以 Node/JSDOM contract 验收。
3. 最后完成 Story D：迁移所有新 golden、行为矩阵、capability report，确认旧 runtime/门禁/迁移材料零可达。
4. 每轮由 Pi 执行生产代码和自测，主 Agent 编写/运行独立测试；验收通过后使用 `英文类型(英文作用域): 中文句子` 提交。

只有同时满足以下条件，P6.1、RFC-6101、RFC-6201 才能标记 `implemented`：

- 四大 contract 只有一份现役定义，旧输入 fail-closed；
- 生产路径只连接新 orchestrator/source/Profile/exporter，legacy runtime 零可达；
- 新 golden、行为矩阵、capability/degradation report 完成，旧兼容基线不再是 gate；
- Node/JSDOM、typecheck、lint、release check/drill、CLI/website/package smoke 和链接审计通过；
- 文档、索引和交接快照都指向本文件，工作区残留已由用户确认后再清场。

在这些条件满足前，不能给出“彻底完成”的日期承诺；可以按上表的 Story B -> C -> D 批次推进并在每轮验收后更新本文件。

## 6. 知识收口事实面

| 事实面 | 状态 | 说明 |
|---|---|---|
| 代码 | `changed-and-verified` | 本轮 media carrier 批次已独立验收；其余 pending 按第 4 节列明 |
| 运行态 | `verified-current` | 本地 package/release drill 只覆盖新 exports；无生产部署面 |
| 文档 | `changed-and-verified` | 本文件作为现役快照，索引和架构文档改指向本文件 |
| 规则 | `verified-current` | `CLAUDE.md` 与工程硬约束保持一致 |
| 记忆 | `not-applicable` | 项目无获准写入的长期 Agent memory |
| 工作区 | `pending` | 不删除历史快照、生成报告或 worktree；保留复核现场等待用户确认 |
