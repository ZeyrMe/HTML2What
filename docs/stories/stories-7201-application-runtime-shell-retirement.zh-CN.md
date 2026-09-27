# RFC-7201 Stories：Application runtime shell 退役

父 RFC：[RFC-7201](../rfc/rfc-7201-application-runtime-shell-retirement.zh-CN.md)（`implemented`）  | Story pack 状态：`implemented`

> 独立 residual 批次；不复活 P2.4/P6.1 兼容目标，不重新打开 RFC-6201。全程零 golden diff。

## Story A：定义 runtime record 与 preparation boundary（`implemented`）

**代码落点**

- 新增 `src/application/runtime.ts`（或在 `extract.ts` 内联，实施时二选一并记录）：`ExtractionRuntime` 类型与工厂函数，字段逐一对照 `extraction-session.ts` 现有私有字段（`_schemaOrgData`、`_schemaOrgExtracted`、`_metaTags`、`_metadata`、`_mobileStyles`、`_smallImages`、`_entryCloneMs`、context）。
- 新增 `prepareDocument`（含 `normalizeExplicitUrl` 吸收）：ownership clone、URL 归一化、`ProcessingContext` 构造、entry clone 计时。
- 本 Story 不删除 `ExtractionSession`；runtime record 先与 session 并存但由 extract.ts 实际使用或仅类型就绪（以不产生 dual path 为前提：不引入运行时开关）。

**测试范围**

- 新增 runtime/host contract 测试：runtime 工厂字段初值、preparation 后 context 只读；
- 复用 `tests/no-mutate-live-doc.test.ts` 作为 ownership clone 回归；
- Node/JSDOM 定向子集、typecheck。

**验收记录（2026-09-27）**

- `tests/contract/rfc-7201-runtime-preparation.test.ts`、`tests/contract/input-preparation-helpers.test.ts`、`tests/no-mutate-live-doc.test.ts`：24/24 通过；JSDOM runtime contract：7/7 通过；
- `npm run typecheck`、`git diff --check`：通过；
- 未修改 golden、公共 API 或 stage 算法；未引入 dual-run、compat 或 rollback flag。

**禁止事项**

- 不改动 stage 算法、golden、公共 API；
- 不在 runtime record 上添加方法或继承；
- 不引入模块级可变状态。

## Story B：迁移 fallback/async/policy/attempt host（`implemented`）

**代码落点**

- `src/application/extract.ts`：四个 host 工厂改为 `(runtime, …) => Host` 的普通函数（schema fallback、async source recovery、canonical attempt policy、canonical attempt execution host），方法体从 session 私有方法逐字搬迁，仅把 `this._x` 改为 `runtime.x`；
- `ExtractionSession` 在本 Story 结束时仍存在与否取决于搬迁完成度，但生产路径必须不再经过 session。

**测试范围**

- schema fallback document contract、async extractor、attempt policy 现有回归全部保持；
- 新增 host contract 测试：lazy cache 命中/失效顺序（重复 schema.org 提取只发生一次）、`AttemptPolicy` 重试事实矩阵不变；
- Node/JSDOM 全量、golden 零 diff。

**验收记录（2026-09-27）**

- runtime host wiring 与 schema/async/sync/canonical recovery contract：49/49 通过；
- `npm run typecheck`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`git diff --check`：通过；
- 生产 `extract.ts` 不再导入 `ExtractionSession`，runtime 是唯一 cache 宿主；未修改 golden、公共 API 或 stage 算法；
- 全量测试剩余 2 个 `release-drill` stale-dist 环境失败，已在基线 `6d001cd` 复现，留待 Story C 的 release 验收清理。

**禁止事项**

- 不改变 `AttemptPolicy`/`SourceFallbackPolicy` 语义与求值顺序；
- 不重写 stage 算法；
- 不新增兼容投影或 dual path。

## Story C：删除 ExtractionSession、迁移测试和文档（`implemented`）

**代码落点**

- 删除 `src/application/extraction-session.ts` 与全部 `ExtractionSession` 引用（39 nodes / 19 files 影响面内的 import、类型、注释性 API 说明按实际代码清理）；
- 删除/迁移所有 session-specific test seams（构造、子类化、mock session 的辅助）；
- 更新架构文档、PRD/RFC/Story 索引与审计快照中对 `ExtractionSession` 的现役描述。

**测试范围**

- `rg "ExtractionSession" src/` 零命中作为 fail-closed 静态证据（可落为契约测试）；
- Node/JSDOM 全量、typecheck、build、lint 五项、release:check、golden/full-manifest 零 diff、`git diff --check`。

**禁止事项**

- 不保留任何兼容 alias、rollback flag、runtime dual path；回滚仅允许 `git revert`；
- 不修改 `tests/golden` 期望值。

**验收记录（2026-09-27）**

- 删除清单：`src/application/extraction-session.ts`；生产 `src/` 零 `ExtractionSession`（`rg 'ExtractionSession' src/` 零命中，并由 `tests/contract/rfc-7201-runtime-host-wiring.test.ts` 的 Story C fail-closed 锁死：文件不存在、零 session import、无 compat/rollback/class）；
- 生产路径收敛：`runtime.ts`（record + preparation）+ `runtime-hosts.ts`（Story B 为测试导出的 host 工厂与 lazy cache 函数收拢至此内部模块，未扩张公共 package API）+ `extract.ts`（use case 与 fail-closed 边界）；
- 测试迁移：session 构造/源锁断言全部改写为 runtime/host/application contract（清单见 RFC-7201 Q3 关闭记录），行为断言与 golden 期望未动；
- 全量 Node/JSDOM：319 files / 2270 passed + 1 skipped；typecheck、build、lint 五项、release:check、`git diff --check` 全部通过；golden/full-manifest 零 diff；
- 遗留处置：Story B 记录的 2 个 `release-drill` stale-dist 失败经复核并非环境问题，而是 Story C 代码搬迁改变 tarball 大小/哈希后生成的旧 drill 证据过期；已用官方 `node scripts/release/release-drill.mjs --write` 再生成 `docs/generated/release/drill-report.json`（未改任何测试基线）；另修复 Story A/B 遗留的 3 处 `lint:types` nested assertion（HEAD 基线复现过同样失败，属 RFC-7201 测试自身问题，非基线掩盖）。

## 独立验收（pack 级）

- 生产 src 零 `ExtractionSession`；
- extract.ts 直接持有 runtime record，preparation/host 为显式函数；
- 全部门禁绿色且 golden 零 diff 后，父 PRD P8.1 与 RFC-7201 方可标 `implemented`。
- RFC 开放问题按实施顺序由 Story A/B/C 依次关闭：Story A 落定 runtime record 与 preparation boundary，Story B 落定 host 迁移与生产路径切换，Story C 完成删除、测试迁移与文档收口。
