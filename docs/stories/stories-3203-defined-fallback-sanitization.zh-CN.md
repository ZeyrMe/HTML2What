# RFC-3203 Stories：Unknown fallback 与安全清理

父 RFC：[RFC-3203](../rfc/rfc-3203-defined-fallback-sanitization.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`_stripUnsafeElements`、`_neutralizeUnsafeElement`、`stripUnwantedAttributes`、URL sanitizer。目标边界：DOM fallback 在 `src/stages/normalize/fallback/`，DOM-free 安全 primitives 在 `src/profile/security/`。

## Story A：实现 unknown block/inline fallback

交付：按上下文提升安全子内容或生成 unknown node，所有丢弃均产生 diagnostic。

测试：新增 `tests/contract/profile-fallback.test.ts`，覆盖未知 inline/block/custom element、正文保留和稳定诊断。

验收：不允许通用 raw HTML 逃生口。

## Story B：集中 URL 与属性安全策略

交付：迁移 `isDangerousUrl` 等纯策略，定义 Profile 可接受 URL/字段白名单；canonicalizer 使用统一 policy。

测试：迁移/扩展 `tests/url-scheme-sanitization.test.ts`、`tests/svg-sanitization.test.ts` 和 `tests/template-sanitization.test.ts`，加入 Profile 断言。

验收：安全策略 DOM-free，HTML parser 只在 adapter 测试中。

## Story C：加入资源上限与恶意输入门禁

交付：限制深度、节点数、文本/诊断体积；超限返回可读摘要与 typed error。

测试：新增 `tests/contract/profile-resource-limits.test.ts`，覆盖深树、宽树、循环伪对象、巨大文本和截断诊断。

验收：不栈溢出、不静默返回空文档。
