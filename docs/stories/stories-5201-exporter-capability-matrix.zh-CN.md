# RFC-5201 Stories：Exporter capability matrix

父 RFC：[RFC-5201](../rfc/rfc-5201-exporter-capability-matrix.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：无显式格式能力表，Markdown 分支隐含支持。目标边界：`src/exporters/capabilities/`，与 behavior registry 静态关联。

## Story A：定义 capability descriptor

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：定义 exact/approximate/unsupported、feature granularity、fallback、loss details 与 fixture refs。

测试：新增 `tests/unit/exporter-capability-schema.test.ts`，覆盖非法级别、缺 fallback、unknown behavior、feature 粒度、空 loss、重复 key 和深冻结；聚焦测试 `12/12` 通过。

验收：descriptor 纯数据。

## Story B：录入所有内置格式矩阵

交付：为 legacy/CommonMark/GFM/Obsidian/HTML/plain 对每个 behavior 建占位或正式条目。

测试：新增 `tests/unit/exporter-capability-coverage.test.ts`，断言 behavior x exporter 矩阵无空格、fixture 存在。

验收：unsupported 也必须定义可读 fallback。

## Story C：生成文档与运行 summary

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
