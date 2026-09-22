# RFC-5301 Stories：公共 API 与错误模型

父 RFC：[RFC-5301](../rfc/rfc-5301-public-api-error-model.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/public/` 薄驱动 adapter、`node.ts` async function；`index.ts`/`index.full.ts` 继续只承载 legacy UMD class API。目标边界：core 不反向导入，包级 exports 留给 RFC-5302。

## Story A：定义 read/export 公共类型

交付：定义 async `read`、`exportDocument`、Result/error codes、diagnostics 和 options；只导出稳定 contracts。**状态：`implemented`。**

测试：新增 `tests/contract/public-api-types.test-d.ts`，覆盖 JS/TS 调用、成功/lossy/failure narrowing 和无内部类型泄漏。

验收：结果/Profile DOM-free，无 `any`。主线程通过 `typecheck`、`lint:types` 与类型测试。

## Story B：实现 browser/node 公共 adapters

交付：browser/node 入口组装 DomAdapter/transport/clock 并调用同一 orchestrator；无扩展 API。**状态：`implemented`。** Node adapter 仅在 `src/public/node.ts` 引入 linkedom，browser adapter 通过 `parseHtml` 注入。

测试：新增 `tests/contract/public-api-runtime.test.ts`，在 linkedom/JSDOM/浏览器兼容环境读取相同 HTML 并导出。

验收：core 不检查运行环境或全局 window。主线程通过 linkedom/JSDOM 双 DOM 全量及 browser adapter 注入 parser 测试。

## Story C：提供 Defuddle 兼容层与错误迁移

交付：旧 class/function API 保持兼容，公共 API 与 legacy UMD 解耦，映射结果与错误不暴露新内部路径。**状态：`implemented`。** 包级 compat export 与迁移入口由 RFC-5302 完成。

测试：扩展 full-bundle/node/CLI 测试，新增 `tests/integration/legacy-api-compat.test.ts` 覆盖旧错误与结果字段。

验收：legacy class 入口在 full bundle/release drill 中保持可用，文档明确 RFC-5302 承担 package compat entry 的后续收口。
