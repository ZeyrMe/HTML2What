# RFC-3301 Stories：诊断代码与错误边界

父 RFC：[RFC-3301](../rfc/rfc-3301-diagnostic-taxonomy.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`DebugInfo`、console/debug helpers、异常 catch。目标边界：`src/diagnostics/catalog.ts` 与纯 aggregator。

## Story A：建立诊断 catalog

交付：定义 code namespace、severity、recoverable、stage、location/details schema；录入 pipeline/profile 初始 codes。

测试：新增 `tests/unit/diagnostic-catalog.test.ts`，覆盖 code 唯一性、details validation、稳定序列化。

验收：程序逻辑不依赖 message 文本。

## Story B：统一异常到 Diagnostic/Failure

交付：实现 unknown catch value parser，保留 cause 但默认不序列化 stack；接入 orchestrator 错误边界。

测试：新增 `tests/unit/diagnostic-error-mapper.test.ts`，覆盖 Error/string/object/null、recoverable 与 terminal。

验收：不使用 `catch (err: any)`，不吞异常。

## Story C：实现去重与旧 DebugInfo 投影

交付：按 code/location/handler 聚合 count，并投影旧 debug 字段供兼容 API 使用。

测试：扩展 `tests/debug.test.ts` 并新增 `tests/unit/diagnostic-aggregate.test.ts`，覆盖顺序、去重与旧结果兼容。

验收：默认 diagnostics 不保存完整正文。

