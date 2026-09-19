# RFC-4103 Stories：Source 安全边界与离线 harness

父 RFC：[RFC-4103](../rfc/rfc-4103-source-security-test-harness.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/fetch.ts`、extractor 注入 fetch、`tests/fetch.test.ts`/`proxy.test.ts`。目标边界：transport 在 `src/sources/transport/`，测试完全离线。

## Story A：抽取 Transport port 与本地 mock

交付：定义 request/response/timeout/cancel contract，把 global fetch 包装成外层 adapter；提供可编程 in-memory transport。

测试：新增 `tests/contract/source-transport.test.ts`，覆盖 request metadata、abort、timeout 和未注入能力；不访问 DNS。

验收：core/source selector 不直接调用 global fetch。

## Story B：加入 response 安全限制与 parser

交付：限制 content type、body size、redirect 和 parsing time；JSON/HTML 经 schema/安全 DOM builder 进入 SourceDocument。

测试：新增 `tests/contract/source-response-security.test.ts`，覆盖超大体积、错误类型、重定向环、script/event/dangerous URL。

验收：恶意 payload 不执行脚本，不产生危险 Profile URL。

## Story C：统一脱敏并迁移网络测试

交付：transport diagnostics 清除 cookie/token/URL credentials；把 proxy 和 adapter 测试切到本地 server/mock transport。

测试：重写 `tests/proxy.test.ts` 外网假设；新增 `tests/contract/source-secret-redaction.test.ts`。

验收：CI 断网运行通过，日志/diagnostics 无凭据。

