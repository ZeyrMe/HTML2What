# RFC-5301 Stories：公共 API 与错误模型

父 RFC：[RFC-5301](../rfc/rfc-5301-public-api-error-model.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`index.ts`/`index.full.ts` class API、`node.ts` async function。目标边界：`src/public/` 薄驱动 adapter，core 不反向导入。

## Story A：定义 read/export 公共类型

交付：定义 async `read`、`exportDocument`、Result/error codes、diagnostics 和 options；只导出稳定 contracts。

测试：新增 `tests/contract/public-api-types.test-d.ts`，覆盖 JS/TS 调用、成功/lossy/failure narrowing 和无内部类型泄漏。

验收：结果/Profile DOM-free，无 `any`。

## Story B：实现 browser/node 公共 adapters

交付：browser/node 入口组装 DomAdapter/transport/clock 并调用同一 orchestrator；无扩展 API。

测试：新增 `tests/contract/public-api-runtime.test.ts`，在 linkedom/JSDOM/浏览器兼容环境读取相同 HTML 并导出。

验收：core 不检查运行环境或全局 window。

## Story C：提供 Defuddle 兼容层与错误迁移

交付：旧 class/function API 委托新 API，映射结果与弃用诊断，不暴露新内部路径。

测试：扩展 full-bundle/node/CLI 测试，新增 `tests/integration/legacy-api-compat.test.ts` 覆盖旧错误与结果字段。

验收：兼容层可在明确版本后删除，文档给迁移示例。

