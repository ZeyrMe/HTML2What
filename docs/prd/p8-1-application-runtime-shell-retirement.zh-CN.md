# P8.1 Application runtime shell 退役

状态：`implemented`  | 依赖：P6.1、RFC-6201、P7.1（RFC-7101）  | RFC：[RFC-7201](../rfc/rfc-7201-application-runtime-shell-retirement.zh-CN.md)

## 背景

Graph Assisted 在 commit `8a16e0d` 之后重建为 654 files / 8855 nodes / 84626 edges，application-canonical 社区内聚度 0.1818。审计事实：`ExtractionSession` 仍是 `src/application/extract.ts` 到 canonical attempt/stage 的 runtime shell——一个以 class 私有字段承载跨 attempt cache（schema.org、meta tags、metadata、mobile styles、small images、entry clone 计时）并暴露历史私有方法体的对象，影响 39 nodes / 19 files。它是 `Defuddle` class 的逐字搬迁残留，不是算法归属，而是所有权与生命周期归属的隐式封装。

本 PRD 是 RFC-6201 收口后的**独立 residual**：不复活 P2.4/P6.1 时期的兼容目标，也不重新打开 RFC-6201 的任何 contract。RFC-6201 已经交付了显式 `AttemptPolicy`/`SourceFallbackPolicy`、schema fallback document contract 与五阶段唯一 orchestrator；本 PRD 只拆除包裹它们的 class shell。

## 目标

- 将 `ExtractionSession` class 拆解为：
  - 一个**显式 runtime record**：以普通数据字段描述单次 `read` 调用的全部可变运行时状态（跨 attempt cache、计时、fallback 旗标），生命周期等于一次提取，无跨请求共享；
  - **preparation 函数**：承载 ownership clone 与 `ProcessingContext` 构造；
  - **host 函数集**：以普通函数构造 `SchemaOrgFallbackHost`、`AsyncSourceRecoveryHost`、`CanonicalAttemptPolicyHost`、canonical attempt execution host，参数显式传入 runtime record。
- 最终删除 `src/application/extraction-session.ts`，`src/application/extract.ts` 直接持有 runtime record 并调用 preparation/host 函数。
- 依赖方向收敛为 `application -> core/stages`（含 sources/profile ports），无新增反向依赖。

## 保留行为（零语义变化）

- ownership clone：输入所有权、live DOM 不变、entry clone 计时语义；
- `ProcessingContext` 构造与传递；
- 跨 attempt cache 的命中/失效顺序（schema.org lazy 提取、meta tags、metadata snapshot、mobile styles、small images）；
- `AttemptPolicy` 重试事实矩阵求值与 `SourceFallbackPolicy`；
- schema fallback document contract；
- async source recovery；
- `find -> recover -> filter -> normalize -> export` 五阶段唯一 orchestrator 不变。

## 非目标

- 不重写 filter/normalize/profile 任何 stage 算法本体；
- 不改变 golden 基线（`tests/golden/hard-fork/full-manifest.json` 零 diff）；
- 不恢复任何兼容 facade、legacy response 投影或迁移门禁；
- 不修改公共 API（`read`、`exportDocument`、package exports、错误 union）；
- 不引入 runtime dual path 或回滚开关。

## 验收标准

1. 生产 `src/` 中 `ExtractionSession` 出现次数为零（含类型引用与注释性 API 说明外的实际代码）；
2. `src/application/extraction-session.ts` 文件不存在，`extract.ts` 直接持有 runtime record；
3. Node（linkedom）与 JSDOM 全量测试、typecheck、build、lint 五项、release:check、golden/full-manifest 全部通过；
4. `git diff --check` 干净，golden digest 零 diff；
5. 文档（架构、Story、审计快照）不再把 `ExtractionSession` 描述为现役 runtime。

## 最终验收矩阵（Story C，2026-09-27）

| 验收项 | 结果 |
| --- | --- |
| `rg 'ExtractionSession' src/` | 零命中（契约测试锁死：`tests/contract/rfc-7201-runtime-host-wiring.test.ts` Story C describe） |
| `src/application/extraction-session.ts` | 已删除；生产路径 = `runtime.ts`（record + preparation）+ `runtime-hosts.ts`（host 工厂与 lazy cache）+ `extract.ts`（use case） |
| Node/JSDOM 全量测试 | 319 files / 2270 passed + 1 skipped，零失败 |
| `npm run typecheck` / `npm run build` | 通过 |
| lint 五项（types/behaviors/boundaries/module-boundaries/innerhtml） | 全部通过（`lint:types` 的 3 处 Story A/B 遗留 nested assertion 已在 Story C 改写为单一断言，非基线掩盖；HEAD 基线复现过同样失败） |
| `npm run release:check` / release-drill | 通过；`docs/generated/release/drill-report.json` 为源码树变更后的合法再生成（tarball 大小/哈希随代码搬迁变化，非 stale-dist 基线问题） |
| golden / full-manifest | 零 diff（全量测试内含 golden 校验） |
| `git diff --check` | 干净 |
| 兼容面 | 无 compat alias、无 dual path、无 rollback flag；`runtime.ts`/`runtime-hosts.ts`/`extract.ts` 无 `class `，无公共 API 扩张 |

Story C 同时收拢了 Story B 为测试导出的内部 host 函数：`logRuntime`、`getRuntime*` 懒 cache、`createAttemptExecutionHost`、`runCanonicalAttemptOnRuntime`、`createSchemaOrgFallbackHost`、`createAsyncSourceRecoveryHost`、`createCanonicalAttemptPolicyHost` 迁至 `src/application/runtime-hosts.ts`；`extract.ts` 仅保留 use case、fail-closed 边界与私有 async 组合 host。

## 风险与回滚

- 风险：class 字段搬迁到 record 时丢失 lazy 提取顺序或 cache 失效语义，导致重复 schema.org 解析或 metadata 回退差异。缓解：runtime record 字段逐一对照现有私有字段迁移，host contract 测试先行。
- 风险：host 函数闭包引用旧 `this` 语义引入跨请求状态泄漏。缓解：runtime record 由单次调用构造并丢弃，禁止模块级可变状态。
- 回滚：仅允许 `git revert` 对应批次；不保留任何运行时 dual path、feature flag 或兼容 alias。
