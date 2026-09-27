# Stories-6301：文档收口与漂移治理

状态：`implemented`（仅文档证据）  | 父 RFC：[RFC-6301](../rfc/rfc-6301-document-drift-closeout.zh-CN.md)  | 命运分类：keep（治理性，不产生代码批次）

本 Story pack 是治理性收口，验收只基于文档与链接证据；不包含任何代码、测试或 package 变更。

> 2026-09-27 更新：P6.1 / RFC-6101 / RFC-6201 已随 RFC-6201 最终收口标记 `implemented`（见 [RFC-6201 第 0 节](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md)）；正文中的“保持 `in-progress` / 仍 pending”表述为截至今日之前的历史快照。

## Story A：盘点状态矩阵

状态：`implemented`

交付：核对并确认以下事实与当前代码 / 测试 / git log 一致：

- package exports 为 `.`、`./browser`、`./node`；公共入口为 `read` / `exportDocument`（现役宿主消费 `src/api/*`）。历史：曾存在 `./hardfork` export 与 `src/hard-fork/*` 入口，现已删除。
- 旧模块已删除并经 fail-closed 测试锁定：`src/defuddle.ts`、`src/standardize.ts`、旧 `src/stages/normalize/pipeline.ts`（现役 normalize 编排归 `src/stages/normalize/stage.ts`）、`src/extractors/_base.ts`、`src/elements/callouts.ts`、`src/elements/math*.ts`、`src/sources/extractor-runner.ts`（现为 `src/sources/execution.ts`）、`src/sources/extractor-adapter.ts`、`src/removals/{metadata-block,hidden,selectors,content-patterns,scoring,small-images}.ts`（已迁入对应 stage 边界）。
- 状态决策（历史快照，截至 2026-09-26）：当时 P6.1 / RFC-6101 / RFC-6201 保持 `in-progress`；2026-09-27 起三者均已 `implemented`。RFC-5304 保持 `implemented`；P2.4 / P5.1 及 RFC-2401 / RFC-4401 / RFC-4406 / RFC-5102 / RFC-5103 / RFC-5303 保持 `superseded`（仅历史证据）；merge / deferred 线不作为独立执行线。
- 证据数字只引用[现役审计快照](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)，本 Story 不复制全量测试计数；截至 2026-09-26 的局部批次若未重跑全量，必须在 RFC-6201 与审计快照中明确标为 pending。该条及“JSDOM 全量仍有既有失败”的表述均为历史纪律；2026-09-27 最终验证为 JSDOM 2268 passed + 1 环境 skip。
- 最新核对范围截至当前工作树：normalize 局部遍历替换已覆盖 trailing-heading、SVG、tables、heading title/nav 和 special-link heading detection；剩余算法、fixture/golden 和 JSDOM 全量既有失败仍归 RFC-6201 Story C/D。

## Story B：漂移修正与链接验证

状态：`implemented`

本轮修正：

1. [2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)：在历史收口基础上重新核对四大 contract、外部输入输出、基础设施管线、media carrier 新证据和剩余 pending 项；2026-09-24 的数字和清单只保留历史批次。
2. [RFC 索引](../rfc/README.zh-CN.md)：P6 表新增 RFC-6301 治理条目，明确其状态仅基于文档证据。
3. [Story 索引](../stories/README.zh-CN.md)：新增 stories-6301 条目（A/B/C）。
4. 新建 [RFC-6301](../rfc/rfc-6301-document-drift-closeout.zh-CN.md) 与本文件。
5. README.md 与 CLAUDE.md 经核对已与现役入口一致（无 `compat`/`full`/legacy default class/`src/index.full.ts`/`format: 'markdown'`/website `useAsync` 现役引用）；本轮补齐 CLI/website 到 `src/api/*` 的统一。
6. 本轮补齐 PRD/RFC/Story 索引的行内命运标注，修正 Story 索引顶部陈旧的“状态：规划”，刷新目标模块表的已删除路径锚点，并将 RFC-5304 对已废弃 RFC-5103 的依赖、RFC-6301 对 RFC-6201 的非阻塞引用写明。
7. 本次复核统一 RFC-6201 为四大 contract 的唯一技术定义；更新 2026-09-26 的 Node 全量与 callout 双后端证据，并保留 JSDOM 全量 9 项 pending，不复制过期计数。

验证：`git diff --check` 通过；索引 / 审计 / 本文件内的相对链接均指向存在文件（轻量链接检查）。

## Story C：交接快照

> 当前 normalize 编排现役路径为 `src/stages/normalize/stage.ts`；旧 `src/stages/normalize/pipeline.ts` 已删除。下方若出现 pipeline 字样，仅代表历史批次证据。

状态：`implemented`

截至 2026-09-26（历史快照；当前 P6.1 / RFC-6101 / RFC-6201 均已 `implemented`），当时仍 pending 的代码迁移项全部归入唯一执行 RFC [RFC-6201](../rfc/rfc-6201-engine-contract-closeout.zh-CN.md)，最新事实以[边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)为准（该审计亦已由 RFC-6201 最终收口覆盖）：

- ExtractionSession 内部拆解收尾：session 主体虽已大量抽出为 `src/application/canonical-*.ts` helpers，attempt/retry 的 legacy 语义仍待拆解为显式 policy；`src/stages/ports.ts` 仍是 legacy DOM 步骤的接线层。CLI/website 宿主入口统一已完成，不再是 pending 项。
- 五阶段 ports 内其余 legacy DOM 算法：find 的 scoring 兑底后续、recover 其余 family，以及 normalize 各模块的算法本体替换（当前多为边界迁移而非算法替换）；filter 五类实现及 content-boundary 均已归属 `src/stages/filter/`。
- recover family 局部遍历：media、code、math、callout、footnote 已完成 local-walk contract；其余 recover family 仍待迁移。
- normalize-stage 算法本体替换（`src/stages/normalize/stage.ts` 已吸收编排，旧 `src/stages/normalize/pipeline.ts` 已删除；trailing-heading、picture/image candidate/caption 与 cover-image helper 已完成局部遍历替换，剩余算法和全量回归状态以现役审计快照为准）。
- 剩余 legacy tests / fixtures 迁移（Story D 第 4 批未完成部分）。
- subscript/superscript 的 fixture/golden、行为矩阵与 capability report 验收。

以下限制为历史批次门禁快照（截至 2026-09-26）：上述各项均已在 RFC-6201 最终收口中完成并有独立验证证据；“不得在以上项完成前把 RFC-6201、P6.1 或五阶段 legacy runtime 标记为完成”的条件已满足，二者现已标记 `implemented`。不得通过更新旧 compatibility expected/golden 掩盖漂移的限制仍然有效。
