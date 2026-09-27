# RFC-6301：文档收口与漂移治理

状态：`implemented`（仅基于文档证据，不重新定义任何代码契约）  | 父 PRD：[P6.1](../prd/p6-1-hard-fork-new-engine.zh-CN.md)  | 类型：治理 / 文档  | 执行主线：[RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)  | 现役快照：[2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)  | Story pack：[stories-6301](../stories/stories-6301-document-drift-closeout.zh-CN.md)

> 当前状态（2026-09-27）：P6.1、RFC-6101、RFC-6201 均已 `implemented`（RFC-6201 最终收口提交 `5f2c151`，Node/JSDOM 全量回归与 package smoke 为最终证据）。本文中“保持 in-progress”的状态约束是截至 2026-09-26 的历史快照，不再约束当前状态。

## 1. 背景与问题

硬分叉公共边界切换（RFC-6101）与内部收口（RFC-6201）持续推进期间，规划文档出现了三类漂移：

1. **状态漂移**：旧 PRD/RFC/Story pack 的历史 "implemented" 段落被误读为独立执行线的当前状态；证据数字（测试文件/测试数）落后于实际提交。
2. **入口漂移**：README/CLAUDE/索引可能仍引用旧入口（`compat`/`full`、legacy default class、`src/index.full.ts`、`format: 'markdown'`）或把已删除模块当作现役。
3. **历史/现役边界漂移**：旧执行线（P2.4、P5.1 及其兼容 RFC）没有被明确标注为历史证据，容易与现役 RFC-6201 主线混淆。

本 RFC 是**治理性 RFC**：它只收口文档、索引与状态快照，不改变任何代码、测试、package 配置或代码契约。它的 `implemented` 状态仅基于文档证据（Story A/B/C 的文档验收），不代表任何代码迁移完成。

## 2. 决策

### 2.1 现役公共契约的统一表述

四大核心 contract 的唯一技术定义是 [RFC-6201 §2](rfc-6201-engine-contract-closeout.zh-CN.md#2-四大核心契约)：Public API、Profile、Source、Exporter。本治理 RFC 和其他文档只引用该定义，不复制类型、格式清单或验收边界；这样收口文档本身不会成为第五份 contract。

### 2.2 状态与命运分类的唯一来源

- 当前规划状态的唯一现役快照是 [2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)；2026-09-23/24 审计仅是历史记录。
- 命运分类沿用审计的 keep / merge / deferred / superseded 四分类：
  - **keep（唯一执行线）**：P6.1、RFC-6101、RFC-6201 及其 Story pack；RFC-5304 作为仍适用的发布治理基础保留（`implemented`）。
  - **merge**：P2.1-P2.3、P3.1-P3.3、P4.1-P4.2、P5.2-P5.3 及对应未废弃 RFC/Story，有效契约内容并入 RFC-6201 的四大 contract 与迁移 backlog，原文档仅为历史证据，不再作为独立执行线。
  - **deferred**：P4.3、P4.4 及规则/家族扩展 RFC/Story；触发条件为 RFC-6201 完成且新 contract 验收通过。
  - **superseded（历史证据）**：P2.4、P5.1、RFC-2401、RFC-4401、RFC-4406、RFC-5102、RFC-5103、RFC-5303；只保留历史证据和替代链接，不参与执行归档。
- 状态约束（历史快照，截至 2026-09-26）：P6.1 / RFC-6101 / RFC-6201 当时保持 `in-progress`；RFC-5304 保持 `implemented`；Story pack 继承父 RFC 状态，正文中的历史 "implemented" 段落只代表历史证据。2026-09-27 起 P6.1 / RFC-6101 / RFC-6201 均已 `implemented`。

### 2.3 唯一执行 RFC（历史执行快照）

截至 2026-09-26，RFC-6201 是唯一执行 RFC；当时列出的 ExtractionSession、五阶段算法、normalize 算法和 legacy tests/fixtures 均归入其迁移 backlog，不新开执行线，也不复活 merge/superseded 线的旧验收。2026-09-27 RFC-6201 已完成，后续仅保留第 0 节列明的独立 residual/out-of-scope，不再存在 RFC-6201 backlog。

### 2.4 证据数字与入口的核对纪律

- 全量回归数字与跨 DOM 后端差异只在[现役审计快照](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)维护；本治理 RFC 不复制任何批次计数。最近的局部遍历批次只更新 RFC-6201 与现役审计快照，若某批未重跑全量，必须明确标为 pending；JSDOM 全量的既有失败不能折算成双后端全绿。历史数字不再在本治理 RFC 中平行维护。
- README / CLAUDE.md / 三个 docs 索引不得引用已删除模块（`src/defuddle.ts`、`src/standardize.ts`、`src/extractors/_base.ts`、`src/elements/callouts.ts`、`src/elements/math*.ts`、`src/sources/extractor-runner.ts`、`src/sources/extractor-adapter.ts` 等）作为现役事实。
- 旧线文档明确标注为历史证据；不删除任何历史文件。

## 3. 非目标

- 不重新定义代码契约、公共 API、测试基线或 package 配置。
- 不把任何 merge/deferred/superseded 线升级为 `implemented`。
- 不声称 RFC-6201 / P6.1 完成；内部 legacy runtime 迁移状态由 RFC-6201 及其 Story pack 维护。
- 不删除历史文档或历史证据段落。

## 4. 验收

验收只看文档证据（详见 [stories-6301](../stories/stories-6301-document-drift-closeout.zh-CN.md)）：

1. Story A：盘点状态矩阵与规划审计中的状态、入口、命运分类和证据数字与当前代码 / 测试 / git log 一致。
2. Story B：本轮全部漂移修正的链接可解析，`git diff --check` 无空白错误。
3. Story C：交接快照记录当前 `in-progress` 的代码迁移剩余项与唯一执行线。
