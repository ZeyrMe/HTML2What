# RFC-5301 Stories：公共 API 与错误模型

父 RFC：[RFC-5301](../rfc/rfc-5301-public-api-error-model.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/api/` 薄驱动 adapter、Node async function。目标边界：core 不反向导入，包级 exports 留给 RFC-5302。历史锚点中的 legacy UMD `index.ts`/`index.full.ts` 与 compat 入口已在 RFC-6101 中删除；旧实现路径 `src/public/` 也已删除，现役公共面仅剩 `read` / `exportDocument`。

## Story A：定义 read/export 公共类型

交付：定义 async `read`、`exportDocument`、Result/error codes、diagnostics 和 options；只导出稳定 contracts。**状态：`implemented`。**

测试：新增 `tests/contract/public-api-types.test-d.ts`，覆盖 JS/TS 调用、成功/lossy/failure narrowing 和无内部类型泄漏。

验收：结果/Profile DOM-free，无 `any`。主线程通过 `typecheck`、`lint:types` 与类型测试。

## Story B：实现 browser/node 公共 adapters

交付：browser/node 入口组装 DomAdapter/transport/clock 并调用同一 orchestrator；无扩展 API。**状态：`implemented`。** Node adapter 仅在 `src/api` 的 Node 入口引入 linkedom，browser adapter 通过 `parseHtml` 注入（历史：早期实现在 `src/public/node.ts` / `src/public/browser.ts`，该路径已删除）。

测试：新增 `tests/contract/public-api-runtime.test.ts`，在 linkedom/JSDOM/浏览器兼容环境读取相同 HTML 并导出。

验收：core 不检查运行环境或全局 window。主线程通过 linkedom/JSDOM 双 DOM 全量及 browser adapter 注入 parser 测试。

## Story C：提供 Defuddle 兼容层与错误迁移（已废弃）

历史交付：旧 class/function API 曾保持兼容，公共 API 与 legacy UMD 解耦，并曾新增 `tests/integration/legacy-api-compat.test.ts` 覆盖旧错误与结果字段（该测试已随兼容层一并删除，当前仓库不存在此文件）。**状态：`superseded`（由 [RFC-6101](../rfc/rfc-6101-hard-fork-new-engine.zh-CN.md) 替代）。**

硬分叉后旧 compat/full 入口、legacy default class 与旧错误契约均已从公共面删除，不再作为交付目标；本 Story 的错误模型结论（Result union、闭集错误码、diagnostics 与 error 分离）已被 Story A/B 的 `read`/`exportDocument` 契约吸收，继续生效。
