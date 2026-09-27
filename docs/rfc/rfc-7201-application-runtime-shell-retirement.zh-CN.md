# RFC-7201：Application runtime shell 退役

状态：`implemented`  | 父 PRD：[P8.1](../prd/p8-1-application-runtime-shell-retirement.zh-CN.md)

> 独立 residual：不复活 P2.4/P6.1 的兼容目标，不重新打开 RFC-6201。RFC-6201 交付的 contract（`AttemptPolicy`、`SourceFallbackPolicy`、schema fallback document、五阶段 orchestrator）全部原样复用，本 RFC 只改变它们的宿主形态。

## 决策

### 1. Runtime record schema

引入一个 DOM-free 的普通类型（建议落点 `src/application/runtime.ts` 或 `extract.ts` 内联），描述单次提取的全部可变状态：

```text
ExtractionRuntime {
  // ownership 与 context
  context: ProcessingContext            // preparation 函数构造后只读
  entryCloneMs: number
  // 跨 attempt cache（lazy，字段级）
  schemaOrgData?: unknown
  schemaOrgExtracted: boolean
  metaTags?: MetaTagItem[]
  metadata?: ExtractionMetadataSnapshot
  mobileStyles?: MobileStyleChange[]
  smallImages?: Set<string>
}
```

约束：

- 生命周期 = 一次 `read` 调用；由 preparation 函数创建，调用结束即丢弃；
- 无方法、无继承；所有 lazy 读写通过显式 host 函数完成，cache 命中/失效顺序与现 `ExtractionSession` 私有字段逐一等价；
- 禁止模块级可变状态与单例。

### 2. prepareDocument ownership boundary

preparation 函数（建议 `prepareDocument`）独占：

- 输入所有权 clone（live DOM 不变契约）；
- 显式 URL 归一化（吸收现 `normalizeExplicitUrl`）；
- `ProcessingContext` 构造与 entry clone 计时。

`extract.ts` 在 preparation 之后才创建/接入 runtime record；stage 代码不感知 preparation。

### 3. Minimal host ports

现有四个 host 适配器从 session 方法闭包改为以 `runtime: ExtractionRuntime` 为首参的普通函数工厂：

- `createSchemaOrgFallbackHost(runtime, …)`；
- `createAsyncSourceRecoveryHost(runtime, …)`；
- `createCanonicalAttemptPolicyHost(runtime, …)`；
- canonical attempt execution host（现 `attemptExecutionHost` 方法）。

host 函数只读写 runtime record 的声明字段，不接触其他闭包状态；port 定义仍归 `core/stages`/`sources`，application 只做实现接线。

### 4. 依赖方向

```text
api -> application(extract + runtime + preparation + host) -> core/stages/sources/profile
```

- application 不依赖 api、exporters 具体实现；
- core/stages 不 import application（现有方向保持）；
- 不新增 DOM 实现 import；runtime record 与 host 函数类型 DOM-free（DOM 类型仅经由已存在的 context/attempt 参数出现）。

### 5. Class 删除与测试迁移

- 删除 `src/application/extraction-session.ts` 与 `ExtractionSession` 类型；
- 删除所有 session-specific test seams：以构造/子类化/mock `ExtractionSession` 的测试辅助一律迁移或删除；
- 测试改为验证 runtime/host contract：lazy cache 顺序、ownership clone、attempt policy 求值、schema fallback、async recovery，从最终函数签名导入而非 session 内部方法；
- 五阶段 orchestrator、stage 算法、golden 不动。

## 验收

- `rg "ExtractionSession" src/` 为零命中；
- `src/application/extraction-session.ts` 不存在；
- 新增 runtime/host contract 测试（lazy cache、preparation ownership、host 工厂签名）通过；
- Node/JSDOM 全量、typecheck、build、lint 五项、release:check、golden/full-manifest 零 diff、`git diff --check` 通过。

## 开放问题

| # | 问题 | 关闭 Story |
| --- | --- | --- |
| Q1 | runtime record 的精确字段集与 lazy 语义等价性证明方式 | Story A（已关闭：字段封闭集与 cache 初值由 contract 锁定） |
| Q2 | host 工厂参数形态（runtime 是否与 attempt document 分开传）及 `normalizeExplicitUrl` 归属 | Story A/B（已关闭：preparation 与四类 host 均显式接收 runtime） |
| Q3 | 现有测试中哪些断言绑定 session 内部形态、需要改写为 contract 断言，删除范围最终清单 | Story C（已关闭：最终清单见下） |

### Q3 关闭记录（Story C，2026-09-27）

绑定 session 内部形态并已改写为 runtime/host/application contract 断言的测试（行为断言保留，golden 期望未动）：

- `tests/contract/canonical-error-recovery-host.test.ts`（fail-closed 源锁改指 `runtime-hosts.ts`；集成 smoke 改 `prepareExtractionRuntime` + `runCanonicalAttemptOnRuntime`）；
- `tests/contract/standardize-option-retirement.test.ts`（默认合源锁改指 `runtime.ts`/`runtime-hosts.ts`）；
- `tests/contract/rfc-6201-canonical-attempt-fallbacks.test.ts`（空文档/错误 fallback 集成与源锁改指 runtime host 层）；
- `tests/contract/rfc-6201-async-stage.test.ts`（手写 host 改为生产 `createAsyncSourceRecoveryHost`）；
- `tests/contract/{sync,async}-source-recovery-host.test.ts`、`tests/contract/schema-org-fallback-host.test.ts`（源锁改指 `runtime-hosts.ts`，cache 行为用 `getRuntimeMetaTags`/`getRuntimeMetadata`）；
- `tests/contract/rfc-6201-{stage-input,sync-attempt,application-error-rename,meta-tags-helper,canonical-attempt-execution,canonical-live-measurements,canonical-attempt-assembly,canonical-attempt-precontext,stage-metadata-assembly}.test.ts`、`tests/contract/attempt-options.test.ts`；
- `tests/contract/input-preparation-helpers.test.ts`、`tests/contract/canonical-stage-execution-host.test.ts`（动态导入 session 改为 runtime/runtime-hosts）；
- `tests/contract/{find-stage-schema,find-stage-schema-extraction,find-stage-hidden-content,stage-host-normalize-pipeline-boundary,count-html-words-utility-contract,media-recover-base-url,normalize-url-resolution,neutral-log-prefix}.test.ts`（仅源锁路径改指）；
- 新增 fail-closed 静态锁：`tests/contract/rfc-7201-runtime-host-wiring.test.ts` Story C describe（文件不存在 + 生产 src 零 `ExtractionSession`/零 session import + 无 compat/rollback/class）。

删除清单：`src/application/extraction-session.ts`（唯一生产删除）；session 构造、子类化、mock 辅助零残留。最终验收见父 PRD P8.1 的验收矩阵。
