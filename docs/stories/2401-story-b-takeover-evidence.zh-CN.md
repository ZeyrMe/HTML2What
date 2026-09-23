# RFC-2401 Story B：生产接管验收证据

状态：`superseded`  | 父 RFC：[RFC-2401](../rfc/rfc-2401-engine-takeover-and-legacy-retirement.zh-CN.md)  | 替代 RFC：[RFC-6101](../rfc/rfc-6101-hard-fork-new-engine.zh-CN.md)  | 父 Story：[Stories-2401](stories-2401-engine-takeover-and-legacy-retirement.zh-CN.md)

本文件保留历史生产接管证据；硬分叉不会继续维护 `Defuddle` facade 或旧 response 兼容边界。

## 生产调用链

```text
public entry -> Defuddle facade -> application extraction use case
  -> AttemptPolicy -> runOrchestrator
  -> src/stages/ports.ts stage adapters
```

`Defuddle` 只构造 `ExtractionRequest` 并翻译 `ExtractionResult`。旧 retry 链及其别名（历史 `parseInternal` / `runOrchestratedPipeline`）在 RFC-2401 Story C 的 legacy retirement 中已从 `ExtractionSession`（原 `LegacyExtractionSession`，位于 `src/application/extraction-session.ts`）删除；application use case 是唯一入口，`runOrchestrator` 是唯一五阶段 orchestrator。

## 验收证据

- `tests/integration/engine-takeover.test.ts`：5 tests passed，覆盖入口到 orchestrator 的 spy 路由、facade 禁止依赖、AttemptPolicy 触发摘要、独立 working clone、request URL 优先级与 AbortSignal。
- `npm test`：169 files / 1387 tests passed。
- `npm run test:jsdom`：169 files / 1387 tests passed。
- `npm run typecheck`：root、tests、website 三个 TypeScript 项目通过。
- `npm run build`：node/types/webpack 构建通过；仅保留既有 bundle size warning。
- `npm run release:drill -- --write` 与 `tests/integration/release-drill.test.ts`：发布 tarball integrity、离线消费和全部导出入口通过；生成证据见 [`docs/generated/release/drill-report.json`](../generated/release/drill-report.json)。
- `lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`lint:behaviors`：全部通过。

## 保留范围

本 Story 不删除 legacy 回滚材料、compat adapter 或迁移期门禁；这些属于 Story C，必须在本证据归档后再执行。永久输入、DOM ownership、sanitizer、Profile/ABI、公共 API、golden、XSS 和 no-mutate 门禁继续运行。
