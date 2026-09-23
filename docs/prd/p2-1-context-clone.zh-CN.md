# P2.1 处理上下文与不可变输入副本

状态：`deferred`  | 依赖：P0  | 类型：新契约重基线

子 RFC：[RFC-2101](../rfc/rfc-2101-read-input-context.zh-CN.md)、[RFC-2102](../rfc/rfc-2102-immutable-dom-clone.zh-CN.md)、[RFC-2103](../rfc/rfc-2103-document-preparation.zh-CN.md)

## 目标

建立一次 `read()` 调用的显式处理上下文，并保证引擎默认只处理工作副本，不修改调用方持有的 live DOM。将 URL、metadata、source、权限、诊断和性能信息从隐式全局参数中集中到上下文。

## 非目标

- 不改变正文寻找算法、过滤阈值或 Markdown 输出。
- 不实现浏览器扩展权限、picker 或 `chrome.*` API。
- 不在本 PRD 引入 Document Profile；上下文可以暂时承载当前 HTML 结果。

## 设计

建议引入以下概念（名称可按现有代码风格调整）：

```ts
interface ReadInput { document?: DomDocumentInput; html?: string; url?: string }
interface ProcessingContext {
  input: ReadInput
  workingDocument: DomDocument
  source: SourceInfo
  diagnostics: Diagnostic[]
  timings: StageTiming[]
  options: ReadOptions
}
```

`DomDocumentInput` 是宿主输入能力，`DomDocument` 是引擎使用的窄 port；两者都不得绑定 linkedom、JSDOM 或浏览器私有类。

入口负责校验输入、克隆 `Document`、展开允许的 shadow DOM、建立 source 信息；阶段函数只接收上下文或明确的阶段输入，不再从模块变量读取 URL/metadata。

## 行为要求

- `document`、`html` 至少提供一种；输入无效时返回结构化错误。
- 克隆发生在所有可能改写 `srcSet`、lazy image、`noscript` 的操作之前。
- 原文 URL、响应 URL、调用方 URL 的优先级必须写入测试。
- `read()` 默认不执行网络请求；需要 API 的能力由后续 source adapter 显式提供。
- context 中的诊断和计时可以累加，但阶段不得偷偷重置它们。

## 交付物

- `ProcessingContext` 和入口构造器。
- live DOM 不变的回归测试。
- 输入来源、克隆策略和错误码的短文档：[p2-1-input-clone-notes.zh-CN.md](./p2-1-input-clone-notes.zh-CN.md)。
- 从现有 `parseInternal` 迁移的最小适配层。

## 验收标准

1. 对同一 Document 连续调用两次 `read()`，结果相同且调用方 DOM 序列化结果不变。
2. `srcSet`、`noscript`、lazy image 和 `removeImages` 路径均有不变断言。
3. linkedom、JSDOM 测试通过；无新增外网依赖。
4. 现有 fixture Markdown golden 零 diff。
5. 失败输入产生稳定错误码和诊断，不抛出难以定位的内部异常。

## 风险与取舍

DOM clone 会增加内存和耗时。应记录 clone、解析和总耗时；若需要优化，优先采用可配置的输入适配器，而不是重新允许阶段修改 live DOM。
