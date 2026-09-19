# RFC-4201 Stories：Normalization handler ABI

父 RFC：[RFC-4201](../rfc/rfc-4201-handler-abi.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`elements/*`、`standardizeElements` 的规则数组。目标边界：`src/handlers/contracts.ts`；handler 只依赖 DomAdapter/Profile contracts/diagnostics。

## Story A：定义 HandlerDefinition 与 context

交付：定义 id/version/stage/applies/run/dependencies、窄 DomElement 和只读 HandlerContext。

测试：新增 `tests/unit/handler-contracts.test-d.ts`，阻止错误 stage、DOM concrete type、global capabilities 和非法 result。

验收：ABI 无 `any`、fetch/storage/exporter。

## Story B：定义 params/result runtime 校验

交付：handler 发布 params schema；runtime 校验 changed/status/diagnostics/provenance/保护标记。

测试：新增 `tests/unit/handler-validation.test.ts`，覆盖非法 params、unknown behavior、缺诊断的 failed result。

验收：远程规则只能传数据，不能传函数。

## Story C：实现两个示例 handler adapter

交付：从现有逻辑提取一个 recover 示例和一个 normalize 示例，通过 ABI 运行但暂不替换生产路径。

测试：新增 `tests/contract/example-handlers.test.ts`，验证 applies 只读、run 输出、双 DOM 后端和无全局访问。

验收：示例证明 ABI 足够表达现有行为，不为示例扩张通用接口。

