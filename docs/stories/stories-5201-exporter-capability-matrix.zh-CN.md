# RFC-5201 Stories：Exporter capability matrix

父 RFC：[RFC-5201](../rfc/rfc-5201-exporter-capability-matrix.zh-CN.md)  | 顺序：A -> B -> C

历史锚点：无显式格式能力表，Markdown 分支隐含支持。目标边界记录：`src/exporters/capabilities/`，与 behavior registry 静态关联。

父 RFC 当前命运：`deferred`。以下 Story 的局部实现记录不代表 RFC-5201 已完成；能力矩阵必须在 RFC-6201 exporter contract 完成后重新验收。

## Story A：定义 capability descriptor

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：定义 exact/approximate/unsupported、feature granularity、fallback、loss details 与 fixture refs。

测试：新增 `tests/unit/exporter-capability-schema.test.ts`，覆盖非法级别、缺 fallback、unknown behavior、feature 粒度、空 loss、重复 key 和深冻结；聚焦测试 `12/12` 通过。

验收：descriptor 纯数据。

## Story B：录入所有内置格式矩阵

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：为 legacy/CommonMark/GFM/Obsidian/HTML/plain 对每个 behavior 建占位或正式条目。

测试：新增 `tests/unit/exporter-capability-coverage.test.ts`，断言 behavior x exporter 矩阵无空格、fixture 存在。

验收：unsupported 也必须定义可读 fallback。

## Story C：生成文档与运行 summary

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：从同一数据生成支持矩阵文档；export result 汇总实际触发的 loss。

测试：新增 `tests/unit/exporter-capability-report.test.ts`，覆盖文档稳定和运行 summary 与节点一致。

验收：手写文档不能覆盖代码来源。

## Story A 实现记录（本次交付）

### 生产代码

目标边界 `src/exporters/capabilities/`，两个纯数据模块：

- `types.ts` — descriptor schema（零 import，DOM/filesystem/host-global 均无）：
  - 主键 `format`（闭集 `ExportFormat`，来自 `exporters/contracts`）× `behaviorId`（注入闭集，运行时校验 unknown behavior）。
  - 字段：`level`（复用 `ExporterCapabilityLevel`：`exact`/`approximate`/`unsupported`）、`granularity`（`behavior` | `feature`，feature 粒度必须有合法 `featureKey`，格式 `feature.<kebab-case-name>`，behavior 粒度禁止携带）、`fallback`（`{ strategy, summary }`，strategy 复用 RFC-3201 闭集 `BehaviorFallbackStrategy`，summary 必须非空可读）、`lossDetails`（approx/unsupported 必须非空；exact 必须为空）、`fixtureRefs`（非空，匹配 `tests/fixtures/**.html`）。
  - 稳定 issue codes：`invalid-format`、`invalid-behavior-id-format`、`unknown-behavior-id`、`invalid-capability-level`、`invalid-granularity`、`missing/forbidden/invalid-feature-key`、`missing-fallback`、`invalid-fallback-strategy`、`empty-fallback-summary`、`invalid/empty-loss-details`、`loss-details-on-exact`、`invalid/empty-fixture-refs`、`duplicate-capability-key`、`invalid-known-behavior-ids`、`invalid-descriptor-shape`。
- `registry.ts` — 运行时校验与 registry API：
  - `validateCapabilityDescriptor(descriptor, knownBehaviorIds)`：单一 descriptor 校验，issue 按固定字段顺序返回（确定性、可 golden）。
  - `createCapabilityRegistry(descriptors, { knownBehaviorIds })` → Result（`{ ok: true, registry }` 或 `{ ok: false, issues }`）：任何 per-descriptor 或交叉违规（重复主键、注入的 knownBehaviorIds 非法）整体 fail-closed，不建 registry。
  - `assertValidCapabilities(descriptors, options)`：throw 型契约（`RangeError` 携带全部 issue），供构建期录入使用。
  - registry 查询：`listCapabilities()`（按 format×behaviorId 稳定排序）、`listFormats()`、`getCapability(format, behaviorId)`、`getCapabilitiesByFormat`、`getCapabilitiesByBehavior`。

### 边界与约束

- 未知 behavior 闭集通过依赖注入获得：调用方（Story B）传入 `initialBehaviorRegistry.listBehaviorIds()`；本模块不 runtime import `profile/behaviors/registry`（module-boundary 门禁仅允许 `profile/behaviors/types` type-only）。
- fallback strategy 闭集以字面量镜像 + 编译期双向恒等检查固定（与 `exporters/contracts.ts` 同法）。
- 无 `any`、无类型逃逸断言、无生产非空断言、无 DOM/filesystem/host global/具体 JSDOM/linkedom 依赖；注册产物深冻结、全新拷贝（与调用方输入无别名）、稳定排序。
- Story A 不录入任何 exporter 矩阵条目（Story B 负责）；本交付仅提供 schema、validator 与 create/validate registry API。

### 自测

- `npm run typecheck`（含 `noUncheckedIndexedAccess`）、`npm run lint:types`、`npm run lint:boundaries`、`npm run lint:module-boundaries`（确认新目录 10 个 exporter 文件含 capabilities 两文件均过）、`npm run lint:innerhtml` 全部通过。
- 临时 smoke（不入库）：非法 level → `invalid-capability-level`；缺/空 fallback → `missing-fallback`/`invalid-fallback-strategy`/`empty-fallback-summary`；approximate 空 loss → `empty-loss-details`；unknown behavior → `unknown-behavior-id`；重复 key → `duplicate-capability-key`；throw 契约触发 `RangeError`；产物深冻结。

## Story B 实现记录（本次交付）

### 生产代码

- `src/exporters/capabilities/formats.ts`（新增）— capability 矩阵的六格式闭集 `CapabilityFormat`（`markdown`/`commonmark`/`gfm`/`obsidian`/`html`/`plain`）：
  - `markdown` 即 legacy Markdown exporter 的已注册 `ExportFormat` id；其余五个为 RFC-5202/5204 尚未注册 renderer 的前瞻格式，故矩阵自带闭集而不改动 `exporters/contracts` 的已注册闭集（避免破坏现有 `isExportFormat` 契约）。
  - 编译期子集检查 `[ExportFormat] extends [CapabilityFormat]` 固定两集在已注册侧不漂移。
  - `CAPABILITY_FORMATS` / `isCapabilityFormat()` 运行时闭集；模块 DOM/filesystem/host-global 均无。
- `src/exporters/capabilities/types.ts`、`registry.ts`（修改）— descriptor `format` 字段与 registry 查询 API 改用 `CapabilityFormat`（`./formats`）；其余 Story A 校验规则不变。
- `src/exporters/capabilities/built-in.ts`（新增）— 纯数据 claim 表 + 构建器：
  - `BUILTIN_CAPABILITY_CLAIMS`：按 `格式 → Profile kind` 的 reviewed 声明表（level、fallback strategy+summary、lossDetails）；behavior 粒度，exact 不带 loss，approximate/unsupported 均带非空 loss。
  - `buildBuiltinCapabilityMatrix(seeds)` / `assertBuiltinCapabilityMatrix(seeds)`：注入式构建，fail-closed 新增 issue codes `missing-format-claim`（某 behavior 在任一格式缺条目，即新 behavior 缺矩阵条目时构建失败）、`unused-claim-kind`（表内残留无 behavior 匹配的旧 kind）、`invalid-seed`。
  - 产物经由 Story A `createCapabilityRegistry` 校验（闭集、fallback、loss、fixture、深冻结、排序），复用而非重写校验。
- `src/exporter-capabilities.ts`（新增，组合根）— `builtinCapabilityRegistry`：模块加载时以 `initialBehaviorRegistry.listBehaviors()` 的完整 behavior id 集合与 fixtureRefs 注入构建（144 条 = 24 behavior × 6 格式），任何违规立即抛 `RangeError`。该文件位于 `src/exporters/` 之外，因 exporter module-boundary 禁止运行时导入 behavior registry——依赖方向始终是引擎侧注入，exporter 不得反向依赖。

### 数据来源与不可漂移性

- behavior id 闭集与 fixtureRefs 均来自 `initialBehaviorRegistry`（不手写复制）；claim 表只按 kind 声明能力，fixture ref 全部为真实 `tests/fixtures/**.html` 路径。
- 矩阵分布：exact 94 / approximate 39 / unsupported 11；所有 approximate/unsupported 均有可读 fallback（plain-text / html-passthrough）与非空 lossDetails，exact 也声明 fallback。
- 定点修正（独立复核后）：legacy markdown（`markdown`）的 mathBlock、mathInline、callout、table、footnoteRef 五项与实际 renderer（`src/exporters/legacy-markdown/profile/renderer.ts`：`$$`/`$` 数学、`> [!kind]` callout、原生 pipe table、`[^reference]` 脚注）一致，改为 exact 并删除不成立的 lossDetails；Profile 当前 table 节点仅 header/rows/cells，无 colspan/rowspan 可损失。

### 自测（未修改 tests/**）

- `npm run typecheck`、`npm run lint:types`、`npm run lint:boundaries`、`npm run lint:module-boundaries`（12 个 exporter 文件含 capabilities 四文件）、`npm run lint:innerhtml`、`npm run build` 全部通过。
- `npx vitest run tests/unit/exporter-capability-schema.test.ts tests/unit/exporter-contracts.test.ts` 20/20 通过；全量 `npm test` 139 文件 / 1208 用例全部通过（Story A 契约未被破坏）。
- 临时 smoke（不入库）：矩阵 144 条、六格式齐全、全部 fixture ref 存在于仓库；注入未覆盖 behavior → 6 条 `missing-format-claim` fail-closed；移除 seed → `unused-claim-kind` fail-closed。
- 收尾复查：`built-in.ts` 六格式 claim 表均为 24 kind、无缺项、无残留项、无重复键；矩阵 144 条主键唯一；逐条复核 exact 无 loss、degraded 有非空 loss、fallback summary 非空、fixture 非空；`npm run typecheck` 复跑通过。

## Story C 实现记录（本次交付）

### 生产代码

- `src/exporters/capabilities/report.ts`（新增）— 纯数据 Markdown 支持矩阵文档生成器 `generateCapabilityMatrixReport(registry)`：
  - 文档完全由 registry descriptor 数据生成：格式节按 `CAPABILITY_FORMATS` 固定顺序输出全部六种 `CapabilityFormat`（`markdown`/`commonmark`/`gfm`/`obsidian`/`html`/`plain`，无条目的格式也会出现并标注）；behavior 行按 registry 主键序（format × behaviorId）；每行 level、fallback strategy+summary、loss details、featureKey（feature 粒度时）、fixture refs 全部回显自 descriptor，无任何手写格式/behavior 单元。
  - 每节附 exact/approximate/unsupported/total 固定顺序的分布摘要；Overview 列出六格式一行摘要。
  - 确定性：同一 registry 输入必产生 byte 相同输出；固定单一尾换行；无时间戳、无绝对路径、无页面原文（仅 descriptor 字段与固定 boilerplate）。
- `src/exporters/capabilities/loss-summary.ts`（新增）— 运行时 loss summary API `summarizeExportLoss({ registry, format, capabilityEntries, degradations? })`：
  - 输入使用 RFC-5101 contracts 的 `ExportCapabilityEntry` / `ExportDegradation`（type-only + 闭集运行时镜像校验，符合 module-boundary 门禁）。
  - 输出仅包含实际触发 `approximate`/`unsupported` 的条目：`kind`、`behaviorId`（优先 `behavior.<kind>.default`，无 default 且多候选时 fail-closed `ambiguous-descriptor`）、`level`、`fallbackStrategy`、`lossDetails`（来自 descriptor）、`count`；按 (behaviorId, level) 固定排序；`exact` 永不出现。
  - fail-closed Result（`ok: false` + 稳定 issue codes）：`unknown-format`（含注册表无该格式条目的 `empty-format-matrix`）、`unknown-kind`、`unknown-level`、`unknown-degradation-strategy`、`duplicate-kind`、`duplicate-degradation`、`invalid-count`（非整数/负数，capability 与 degradation 均校验）、`missing-descriptor`、`ambiguous-descriptor`、`level-mismatch`（entry level 与 descriptor 不一致）、`invalid-capability-entries`（`capabilityEntries` 缺失或非数组，fail-closed 不再静默当空列表）、`invalid-degradations`（`degradations` 字段存在但非数组）、`degradation-mismatch`（degradation strategy 与 descriptor 不一致、无对应降级 capability entry、降级 capability entry 无对应 degradation、degradation count 与 capability count 不一致、或 exact capability 上携带 degradation）。
- `src/exporter-capabilities.ts`（修改）— 组合根追加 re-export：`generateCapabilityMatrixReport` 与 `summarizeExportLoss` 及其类型，用户可从单一入口调用。

### 边界与约束

- 两个新模块均 DOM-free、filesystem-free、host-global-free：runtime import 仅限 `exporters` 内部（`./formats`、`./registry`、`../contracts` 闭集镜像）；`profile/*` 仅 type-only。不重复 claim 来源——全部读取 Story B 的 `builtinCapabilityRegistry`；不改动现有 exporter 行为；无 `any`、无类型逃逸、无生产非空断言。

### 自测（未修改 tests/**）

- `npm run typecheck`（含 `noUncheckedIndexedAccess`）、`npm run lint:types`、`npm run lint:boundaries`、`npm run lint:module-boundaries`（14 个 exporter 文件）、`npm run lint:innerhtml` 全部通过。
- 全量 `npm test`：141 文件 / 1228 用例全部通过（Story A/B 契约未破坏）。
- 临时 smoke（不入库）：文档六节齐全、144 behavior 行、二次调用 byte 相同、单一尾换行、无绝对路径/时间戳；loss summary happy path（exact 排除、排序、strategy/lossDetails/count 正确）；fail-closed 用例覆盖 unknown format/kind/level、缺失或非数组输入、负 count、重复 kind、level mismatch、缺失/错误/计数不一致的 degradation、exact 上 degradation，均返回预期 issue code；全 exact 输入返回空 items。

### 主 Agent 独立验收

- [x] `tests/unit/exporter-capability-report.test.ts`（14/14；文档稳定性、144 条矩阵行、运行 summary 与节点一致、exact 排除与 fail-closed 分支）
