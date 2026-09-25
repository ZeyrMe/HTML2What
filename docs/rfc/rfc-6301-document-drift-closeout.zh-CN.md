# RFC-6301：文档收口与漂移治理

状态：`implemented`（仅基于文档证据，不重新定义任何代码契约）  | 父 PRD：[P6.1](../prd/p6-1-hard-fork-new-engine.zh-CN.md)  | 类型：治理 / 文档  | 执行主线：[RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)  | 现役快照：[2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)  | Story pack：[stories-6301](../stories/stories-6301-document-drift-closeout.zh-CN.md)

## 1. 背景与问题

硬分叉公共边界切换（RFC-6101）与内部收口（RFC-6201）持续推进期间，规划文档出现了三类漂移：

1. **状态漂移**：旧 PRD/RFC/Story pack 的历史 "implemented" 段落被误读为独立执行线的当前状态；证据数字（测试文件/测试数）落后于实际提交。
2. **入口漂移**：README/CLAUDE/索引可能仍引用旧入口（`compat`/`full`、legacy default class、`src/index.full.ts`、`format: 'markdown'`）或把已删除模块当作现役。
3. **历史/现役边界漂移**：旧执行线（P2.4、P5.1 及其兼容 RFC）没有被明确标注为历史证据，容易与现役 RFC-6201 主线混淆。

本 RFC 是**治理性 RFC**：它只收口文档、索引与状态快照，不改变任何代码、测试、package 配置或代码契约。它的 `implemented` 状态仅基于文档证据（Story A/B/C 的文档验收），不代表任何代码迁移完成。

## 2. 决策

### 2.1 现役公共契约的统一表述

全部现役文档统一以四大核心 contract 表述当前架构：

- **Public API**：`read` / `exportDocument`；package exports 为 `.`、`./browser`、`./node`、`./hardfork`；`compat`/`full` 与 legacy `Defuddle` default class 不是公共 API。
- **Profile**：`ValidatedDocumentProfile` 与 `src/profile/validation` 的 validator（DOM-free）。
- **Source**：`SourceDocument` 与结构化 source failure（`src/sources/contracts.ts` 的闭合 `SourceExtractor`/`SourceExtractorOutput`/`SourceExtractorOptions`）。
- **Exporter**：`commonmark` / `gfm` / `obsidian` / `html` / `plain` 五格式（`src/exporters/`）。

### 2.2 状态与命运分类的唯一来源

- 当前规划状态的唯一现役快照是 [2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)；2026-09-23/24 审计仅是历史记录。
- 命运分类沿用审计的 keep / merge / deferred / superseded 四分类：
  - **keep（唯一执行线）**：P6.1、RFC-6101、RFC-6201 及其 Story pack；RFC-5304 作为仍适用的发布治理基础保留（`implemented`）。
  - **merge**：P2.1-P2.3、P3.1-P3.3、P4.1-P4.2、P5.2-P5.3 及对应未废弃 RFC/Story，有效契约内容并入 RFC-6201 的四大 contract 与迁移 backlog，原文档仅为历史证据，不再作为独立执行线。
  - **deferred**：P4.3、P4.4 及规则/家族扩展 RFC/Story；触发条件为 RFC-6201 完成且新 contract 验收通过。
  - **superseded（历史证据）**：P2.4、P5.1、RFC-2401、RFC-4401、RFC-4406、RFC-5102、RFC-5103、RFC-5303；只保留历史证据和替代链接，不参与执行归档。
- 状态约束：P6.1 / RFC-6101 / RFC-6201 保持 `in-progress`；RFC-5304 保持 `implemented`；Story pack 继承父 RFC 状态，正文中的历史 "implemented" 段落只代表历史证据。

### 2.3 唯一执行 RFC

RFC-6201 是唯一执行 RFC。所有剩余代码迁移工作（ExtractionSession 内部拆解收尾、五阶段 ports 内其余 legacy DOM 算法、`src/stages/normalize/stage.ts` 内算法本体、剩余 legacy tests/fixtures）都归入 RFC-6201 的迁移 backlog，不新开执行线，也不复活 merge/superseded 线的旧验收。

### 2.4 证据数字与入口的核对纪律

- 审计快照中的全量回归数字必须以当轮 `npm test` 实际输出核对更新；当前核对为 **264 个测试文件 / 2073 个测试全部通过**（2026-09-26，包含 schema.org fallback、normalize URL resolution、normalize SVG、metadata-block、raw-latex、media recover、code recover、math recover、callout recover、footnote recover 局部遍历替换、trailing-heading 局部遍历替换和 host-entry-unification contract）。更早的 251/1981、252/1984、254/2020、255/2024、256/2028、257/2032、258/2036、259/2038、260/2043、261/2048、263/2054、264/2069 等数字只属于历史批次。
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
