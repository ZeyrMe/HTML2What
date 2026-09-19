# RFC-2101 Stories：ReadInput 与 ProcessingContext

父 RFC：[RFC-2101](../rfc/rfc-2101-read-input-context.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/defuddle.ts` constructor/`parse()`、`src/node.ts`、`src/types.ts`。目标边界：`src/core/input/` 只拥有输入与一次调用上下文；不得导入 extractor、removal 或 exporter。

## Story A：定义输入、选项与错误契约

交付：新增 `src/core/input/contracts.ts`，定义 `ReadInput`、冻结后的 `ReadOptions`、`InputError` 和 URL 来源枚举；只包含类型与纯校验。

测试：新增 `tests/unit/read-input-contracts.test.ts`，覆盖 document/html 至少一个、空输入、非法 URL、判别联合 exhaustiveness；运行类型测试确认无 `any`。

验收：不修改 `Defuddle`；模块可在无 DOM 实现时导入；只依赖 core primitives。

## Story B：创建 ProcessingContext 工厂

交付：新增 `src/core/input/create-context.ts`，合并并冻结 options，按显式 URL、document URL、fallback URL 产生 effective URL，初始化 diagnostics/timings。

测试：新增 `tests/unit/create-context.test.ts`，覆盖 URL 优先级、options 不可变、两次调用状态隔离和 invalid input result。

验收：工厂无全局状态，不读取 `window/document`，暂不 clone DOM。

## Story C：接入旧入口兼容桥

交付：让 `src/defuddle.ts` 与 `src/node.ts` 先创建 context，再通过薄桥调用现有实现；旧 API 签名和结果保持不变。

测试：扩展 `tests/dom-compat.test.ts` 验证 browser/node 输入得到相同 effective URL；运行 `tests/fixtures.test.ts` 与 `tests/full-bundle.test.ts`，Markdown golden 零 diff。

验收：`parseInternal` 不再自行计算默认 options/URL；新桥是唯一 context 创建入口。

