# 硬分叉契约收口与文档状态审计（2026-09-24）

> 这是当前规划状态的唯一现役快照。2026-09-23 的审计和架构收尾文件保留为历史记录，不再作为当前状态来源。

## 结论

公共 package surface 已完成硬分叉切换：当前 exports 为 `.`、`./browser`、`./node`、`./hardfork`，公共入口为 `read` 与 `exportDocument`。但是内部生产管线仍包含 legacy-compatible extraction/session/stage adapter 语义，因此 P6.1 和 RFC-6101 不能继续标记为整体 `implemented`。

下一阶段由 [RFC-6201](rfc/rfc-6201-engine-contract-closeout.zh-CN.md) 负责收口。它不恢复旧兼容目标，而是把剩余工作重新定义为四个新 contract 和一条内部迁移路径。Story A 已验收；Story B/C 的 canonical 子步骤持续推进：五阶段输入已迁移到 canonical stage metadata、canonical attempt 的空文档与异常分支直接构造 `CanonicalStageExport`、ConversationExtractor、公共 `read`、CLI 与 website worker/playground 生产路径均已脱离 `src/defuddle.ts` facade 与 `DefuddleResponse`。Story D 第 1、2、3 批已完成：ExtractionSession 的 session-level legacy projection、`runAttempt()` facade 与 async compatibility wrapper 已删除，website worker/playground 已迁移，`src/defuddle.ts` 已从生产删除；剩余为 legacy tests/fixtures 与兼容材料的后续删除。

## 现役状态矩阵

| 事实面 | 状态 | 结论 |
| --- | --- | --- |
| 公共 API | `changed-and-verified` | `read` / `exportDocument` 已是现役入口；旧 `compat` / `full` 不在 exports map |
| Profile / exporter | `story-a-verified` | RFC-6201 Story A 已完成闭集契约、fail-closed 输入和 golden 验收；内部 legacy 管线仍待 Story B-D 迁移 |
| Source contract | `in-progress` | hard-fork `read` 与公共 `read` 均已把 `SourceDocument` 的 owned document 交给 application extraction；ConversationExtractor 的临时文档也已直接走 canonical `ExtractionSession.runAttemptCanonical()`，不再重入 legacy facade。session 内部仍以 DOM/legacy extractor helper 为主 |
| Orchestrator | `in-progress` | export port 已输出 `CanonicalStageExport`，五阶段输入已迁移到 DOM-free `CanonicalStageInputMetadata`（`src/stages/canonical-input.ts`）；但 find/recover/filter/normalize 仍包装 legacy DOM 算法，session 仍保留 legacy projection |
| Legacy retirement | `pending` | 生产 `src/public/read.ts`、`src/cli.ts`、ConversationExtractor、`website/src/convert.ts` 与 website client 已不 import `src/defuddle.ts` 或 `DefuddleResponse`；ExtractionSession 的 session-level `runAttempt()`/legacy projection/async compatibility 已在 Story D 第 1 批删除，`src/defuddle.ts` facade 已在第 3 批从生产删除，但 legacy tests/fixtures 与旧 compatibility harness/gates 仍可达，等待第 4-5 批 |
| 文档 | `changed-and-verified` | 活跃索引、README、CLAUDE 和状态快照已按本文件对齐 |
| 规则 | `verified-current` | 工程硬约束仍以 `docs/engineering-constraints.zh-CN.md` 为准 |
| 记忆 | `not-applicable` | 没有获准写入的长期 Agent memory |

## 文档状态

### PRD

- `in-progress`：P6.1（公共边界切换已完成，等待 RFC-6201 收口内部运行时）、P4.3、P4.4、P5.2、P5.3。
- `deferred`：P2.1、P2.1 input notes、P2.2、P2.3、P3.1、P3.2、P3.3、P4.1、P4.2。
- `superseded`：P2.4、P5.1。

### RFC

- `implemented`：RFC-4405、RFC-5304。
- `in-progress`：RFC-4301 至 RFC-4303、RFC-4402 至 RFC-4404、RFC-5101、RFC-5201 至 RFC-5204、RFC-5301 至 RFC-5302、RFC-6101、RFC-6201。
- `deferred`：RFC-2101 至 RFC-2103、RFC-2201 至 RFC-2203、RFC-2301 至 RFC-2302、RFC-3101 至 RFC-3103、RFC-3201 至 RFC-3203、RFC-3301 至 RFC-3303、RFC-4101 至 RFC-4103、RFC-4201 至 RFC-4203（与 P2.1-P2.3、P3.1-P3.3、P4.1、P4.2 的 deferred 状态一致）。
- `superseded`：RFC-2401、RFC-4401、RFC-4406、RFC-5102、RFC-5103、RFC-5303。

其中 `in-progress` 不是“完全没有代码”，而是缺少新 contract 的生产接线、专属验收或父级收口。`deferred` 表示局部代码存在但整条依赖链尚未按新契约重基线。历史实现记录不得直接升级为 `implemented`。

### Story

旧 Story pack 继续继承父 RFC 状态。RFC-6101 的 A-D 仅保留为公共边界切换和历史删除证据，不再声称内部 legacy runtime 已经零可达。RFC-6201 新增少量 Story A-D，分别负责四大 contract、canonical IR、五阶段接线和最终退役验收。

## 文档漂移修复范围

本轮已处理以下现役漂移：

1. README 不再把 `defuddle/compat`、`defuddle/full`、legacy default class 或 `format: 'markdown'` 当作现役 API。
2. CLAUDE.md 不再引用 `src/index.full.ts`、旧 UMD 入口或 legacy 默认类规则。
3. PRD/RFC/Story 索引明确区分“公共边界已切换”和“内部 legacy 迁移未完成”。
4. 2026-09-23 审计文件保留为历史快照，并明确不再是当前状态来源。

## 验收证据

当前工作区已通过：

```text
npm run typecheck
npm test  # 当前基线仍有 website playground/search 的既有失败；本轮定向 contract 与 typecheck 通过
```

Story A 的新增专属 contract tests 与 hard-fork golden 已通过；Story B 的 canonical extraction/policy facts/async extractor/sync attempt/canonical 空文档与异常 fallback 子步骤，以及 Story C 的 stage input（canonical metadata）与 stage export 边界子步骤也已通过专属测试。Story D 第 1 批已删除 ExtractionSession 的 session-level legacy projection、`runAttempt()` facade 与 async compatibility wrapper；第 2 批的 website worker、playground 与网站 API 文档已迁移到 `read`/`exportDocument`；第 3 批已删除生产 `src/defuddle.ts`，并将历史 facade 限制到测试 helper。定向 RFC-6201 contract 本轮 13/13，Story D 第 3 批定向入口/边界测试 29/29，`npm run typecheck`、`lint:types`、`lint:behaviors`、`lint:module-boundaries`、`lint:innerhtml` 与 `npm run build` 通过。剩余 legacy tests/fixtures 和旧 compatibility harness/gates 仍待 Story D 第 4-5 批删除。
