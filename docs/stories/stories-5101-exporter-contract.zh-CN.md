# RFC-5101 Stories：Exporter contract

父 RFC：[RFC-5101](../rfc/rfc-5101-exporter-contract.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`markdown.ts` 返回字符串，`DefuddleResponse` 混合内容/metadata。目标边界：`src/exporters/contracts.ts`，DOM-free。

## Story A：定义配置与结果 union

交付：定义 format、通用/方言 options、output/mediaType、success/lossy/failure result 和 diagnostics。

测试：新增 `tests/unit/exporter-contracts.test.ts`，覆盖判别联合、默认配置、非法 format 和 exhaustive consumer。

验收：输入只能是 validated Profile brand。

## Story B：实现 exporter 输入/配置 validator

交付：公共边界先验证 Profile version 与 option schema，再调用 renderer；invalid 不被 renderer 修复。

测试：新增 `tests/unit/exporter-validation.test.ts`，覆盖 invalid Profile、unknown option、unsupported schema version。

验收：validator 无 DOM/source/rules 依赖。

## Story B 实现说明（已实现）

- 新增 `src/profile/validation/exporter.ts` 作为公共 exporter 输入边界：先运行现有 DOM-free `validateDocumentProfile`，并在 exporter 边界要求显式 `schemaVersion`；只有零问题 Profile 才在 validator 模块内部生成 opaque `ValidatedDocumentProfile`。
- `validateExporterOptions` 对 top-level、common、formats、markdown namespace 的未知字段、对象形状、base URL、frontmatter、failure policy 和 markdown flavor 做 fail-closed 校验；省略整个 options 仅在 combined request 中使用默认值，显式 `undefined` 不被静默归一化。
- `validateExporterRequest` 接受 `unknown`，同时验证 Profile 与 options，输出稳定冻结的 success/failure union；Profile 深拷贝并深冻结，输入对象及其嵌套值不被冻结、不被修改、也不与结果共享可变引用。
- validator 只依赖 DOM-free Profile validator 与 exporter contracts，不访问 DOM、source、rules、handlers、registry 或网络；RFC-3301 diagnostic catalog/path 的完整校验仍由后续公共诊断边界负责。

## Story B 独立验收（已通过）

- `tests/unit/exporter-validation.test.ts`：8 个用例覆盖 invalid/unsupported Profile、显式 schema version、unknown option、显式 undefined、combined request path re-root、默认配置和输入别名隔离；`tests/unit/exporter-validation.test-d.ts` 覆盖未验证 Profile 不能赋给 validated brand。
- 相关回归：exporter contracts、module boundaries、profile validator/version 共 4 文件、52 用例通过；`npm run typecheck`、`lint:types`、`lint:boundaries` 与 `lint:module-boundaries` 通过。

## Story A 实现说明（已实现）

- `src/exporters/contracts.ts` 在保留 P2 `NormalizedHtml` / legacy markdown 编译兼容面的同时，新增 P5 `ValidatedDocumentProfile` brand、`markdown` format 闭集、通用配置与 format namespace options、success/lossy/failure 判别联合、带 Profile path 的 exporter diagnostics、capability summary 与深冻结 factory。
- exporter contract 仅使用 `import type` 引用 DOM-free Profile 数据模型，不引入 DOM、source、rules、handlers、registry 或宿主全局；`scripts/check-module-boundaries.mjs` 的 allowlist 同步覆盖这些类型模型。
- 结果 factory 对 media type、诊断 code、capability/degradation 计数和重复项执行 fail-closed 校验，并保证输出、诊断、能力摘要和降级列表的确定性排序与深冻结。

## Story A 独立验收（已通过）

- `tests/unit/exporter-contracts.test.ts`：13 个用例覆盖 opaque Profile brand、默认配置深冻结与拷贝、format/mediaType 守卫、success/lossy/failure narrowing、diagnostic path、能力/降级排序及非法输入拒绝；`tests/unit/exporter-contracts.test-d.ts` 覆盖 brand 与闭集 options 的型级排他性。
- 双 DOM 全量：linkedom 与 JSDOM 均为 130 文件、1138 用例通过；`npm run build`、`npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`lint:behaviors` 与 `family:manifest:check` 全部通过。
- `npm run release:drill` 串行验收通过，消费者从离线 tarball 安装并验证 `.`, `./full`, `./node` 三个 exports 入口。

## Story A 修正（第 2 轮，已实现）

- **mint 入口收口（最终）**：不公开 export `validatedProfileBrand` 与 `createValidatedProfile`，删除 `assertFrozenProfile` / 公开铸造 —— Story A 只保留 opaque `ValidatedDocumentProfile` 类型与 `ProfileExporter` port 类型；brand key 为模块私有 `unique symbol`（`declare const`，零运行时值），外部无法从普通 `DocumentProfile` / `NormalizedHtml` / DOM `Document` 铸造 brand。铸造归 RFC-5101 Story B 验证边界（在自己模块内局部铸造）。型级排他由 `tests/unit/exporter-contracts.test-d.ts` 覆盖。
- **运行时闭集校验**：`createExporterCapabilitySummary` 与 `ExportDegradation` factory 对 `ProfileNodeKind`、`ExporterCapabilityLevel`、`BehaviorFallbackStrategy` 做运行时 fail-closed 校验（镜像 profile 闭集常量 + 型级 `ClosedSetIdentity` 双向钉扎，漂移即编译失败）；未知值抛 `RangeError`，不猜不修。模块仍无 profile 运行时依赖。
- **边界 gate 区分 type-only**：`scripts/check-module-boundaries.mjs` 将 `profile/document`、`profile/nodes`、`profile/behaviors/types` 从运行时 allowlist 移到 type-only allowlist —— 仅 `import type` / `export type` / 全 inline-type import 允许；运行时 `import`、副作用 import、`require()`、动态 `import()` 均拒绝（`markdown` 保持运行时 allowlist）。AST 级检查，仓库测试覆盖 type-only、runtime import、`require()` 与动态 `import()`。
- **diagnostic 验证范围文档化**：`ExportDiagnostic` 明确 catalog code 与 JSON Pointer 路径的完整验证属于 RFC-5101 Story B 的公共边界；contract factory 只处理 typed 内部结果（非空 code、string path）。

## Story C：建立内置 exporter registry

交付：静态注册 format -> exporter/capabilities，禁止运行时远程实现；提供 deterministic lookup。

测试：新增 `tests/unit/exporter-registry.test.ts`，覆盖重复 format、未知 format、冻结 registry 和稳定枚举。

验收：registry 只依赖 exporter port/Profile。

### Story C 实现说明（已实现）

- 新增 `src/exporters/registry.ts`：以静态字面量表建立内置 registry，当前注册 `markdown` 格式并固定 `text/markdown` media type；没有运行时注册入口、远程实现或动态代码加载。
- 每个注册项包含静态 capability 声明和可执行 `ProfileExporter | null`；RFC-5102 的 Profile -> Markdown renderer 尚未实现，因此当前 `markdown` 明确为 `renderer: null`，不会把 P2 `NormalizedHtml` exporter 冒充为正式 Profile exporter。
- `createExporterRegistry` 对未知/重复 format、非法 media type、非法 renderer、未知/重复 capability 做 fail-closed 校验；registry、条目、能力列表和 lookup 结果均深冻结，formats 与 capability 按固定顺序枚举。
- `runRegisteredExporter` 对未知格式和尚未具备 renderer 的已注册格式返回稳定 failure outcome；具备 renderer 时只转发已验证 Profile、format 和 options。
- registry 仅运行时依赖 `exporters/contracts`，对 Profile kind 与 validated Profile 均为 type-only 依赖；模块边界门禁保持通过。

### Story C 独立验收（已通过）

- `tests/unit/exporter-registry.test.ts`：5 个用例覆盖内置静态注册、冻结与确定性 lookup、未知格式 failure、能力复制/排序/冻结、重复/非法条目 fail-closed，以及 Profile exporter 转发。
- 独立验收命令：双 DOM 全量测试、`npm run typecheck`、类型/DOM/module-boundary/innerHTML/behavior 静态门禁、`npm run build` 与 `npm run release:drill`。

## 历史收口记录（当时曾标记 RFC-5101 implemented，2026-09-22）

Story A/B/C 均已实现并自测通过，这是 RFC-5101 的历史实现证据。当前 RFC-5101 为 `in-progress`，因为 P5.1 已被 superseded，且 exporter contract 必须按 RFC-6101 的新公共边界重新验收；本段不再代表当前父 RFC 已完成。

代码边界：
- Story A：`src/exporters/contracts.ts` — `ValidatedDocumentProfile` opaque brand（类型仅 re-export）、闭集 format/mediaType/options、success/lossy/failure 判别联合、带 Profile path 的 diagnostics、capability summary 与深冻结 factory（运行时闭集镜像 + `ClosedSetIdentity` 编译期钉扎）。
- Story B：`src/profile/validation/exporter.ts` — `validateExporterProfile` / `validateExporterOptions` / `validateExporterRequest`（`unknown` 入参）：显式 `schemaVersion` 要求、未知字段/显式 `undefined` fail-closed、组合请求 path re-root、brand 模块私有铸造（深拷贝+深冻结，输入不别名不变更）。
- Story C：`src/exporters/registry.ts` — 静态字面量 registry，重复/未知 format、非法 mediaType/renderer fail-closed（`RangeError`），registry/条目/能力深冻结、确定性枚举与 lookup；`runRegisteredExporter` 对未知格式与无 renderer 格式返回稳定 failure。（后续 RFC-5202/5203/5204 已把六种内置格式接入可执行 renderer，均在同一边界内。）

真实验收证据（本收口命令实测）：
- `npx vitest run tests/unit/exporter-contracts.test.ts tests/unit/exporter-validation.test.ts tests/unit/exporter-registry.test.ts` — 3 个文件 21 个用例全部通过。
- `npm run typecheck`（root + tests + website 三个工程，含 `tests/unit/exporter-contracts.test-d.ts` 与 `exporter-validation.test-d.ts` 型级排他用例）通过。
- `npm run lint:types`（无 `any`/断言逃逸）、`npm run lint:boundaries`（无具体 DOM 泄露）、`npm run lint:module-boundaries`（29 个 exporter 文件仅依赖 exporters/ + type-only `profile/*`）、`npm run lint:innerhtml` 全部通过。

已知挂起项（不属于 RFC-5101 范围，不阻塞收口）：exporter diagnostics 的 RFC-3301 catalog code 成员校验与 JSON Pointer 语法校验仍归属后续公共诊断边界（见 Story B 模块 scope note）；`markdown` 之外的格式选项（`plain`/`html`）由后续 RFC 扩展，validator 已同步覆盖。
