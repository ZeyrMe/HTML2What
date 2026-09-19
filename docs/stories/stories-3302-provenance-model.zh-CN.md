# RFC-3302 Stories：文档与节点 provenance

父 RFC：[RFC-3302](../rfc/rfc-3302-provenance-model.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：metadata 来源隐含在 `metadata.ts`，extractor/debug 仅有零散 selector。目标边界：`src/diagnostics/provenance.ts`，DOM-free store 加 adapter references。

## Story A：定义 provenance entry 与 store

交付：定义 source/stage/rule/handler/location/evidence、稳定 ID 和去重 store。

测试：新增 `tests/unit/provenance-store.test.ts`，覆盖相同证据去重、稳定 ID、序列化和非法敏感字段。

验收：entry 不保存 DOM 对象。

## Story B：让 Profile/metadata 引用 provenance

交付：为节点与 metadata claim 增加 provenance refs，扩展 validator 检查悬空引用。

测试：扩展 `tests/unit/document-profile.test.ts` 和 `profile-reference-validation.test.ts`，覆盖多来源 metadata 与悬空引用。

验收：只存 ID，不在每个节点复制历史。

## Story C：接入 source 与 handler 证据

交付：DOM source、extractor/API fallback、handler invocation 产生 provenance；canonicalizer 把最终采用证据写入 Profile。

测试：新增 `tests/integration/provenance-flow.test.ts`，覆盖 DOM、API fallback、handler reconstruction 与 exporter 不按站点分支。

验收：关闭 full provenance 时仍保留最小可解释 summary。

