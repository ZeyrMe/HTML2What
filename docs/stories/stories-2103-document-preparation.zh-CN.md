# RFC-2103 Stories：入口文档准备

父 RFC：[RFC-2103](../rfc/rfc-2103-document-preparation.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`flattenDeclarativeShadowRoots`、`flattenShadowRoots`、`resolveStreamedContent`、metadata/JSON-LD 读取。目标边界：`src/core/input/prepare/`，只建立稳定工作副本，不判断正文。

## Story A：Preparation pass 契约与 metadata 快照

交付：定义 `PreparationPass`、固定顺序 runner 与 `PreparedDocument`；先迁移 metadata/JSON-LD/base URL 快照。

测试：新增 `tests/unit/preparation-runner.test.ts`，覆盖顺序、幂等声明、pass failure 诊断与 metadata 在后续 DOM 变化后不变。

验收：runner 不导入 find/removal/exporter。

## Story B：迁移 shadow DOM 展开

交付：把 declarative/open shadow root 展开逻辑从 `defuddle.ts` 移到 `src/core/input/prepare/shadow-dom.ts`，通过 DomAdapter 操作。

测试：迁移并扩展 `tests/declarative-shadow-dom.test.ts`，覆盖 open/closed、嵌套、重复执行和 linkedom/JSDOM 差异。

验收：closed root 只产诊断；调用方 DOM 不变；fixture 零 diff。

## Story C：迁移 streaming SSR 并接入 prepareDocument

交付：把 React streaming SSR 解析移到独立 pass，组合 metadata/shadow/stream passes，由 context 工厂后、find 前唯一调用。

测试：为 `general--react-streaming-ssr` 增加阶段级断言；新增 `tests/integration/document-preparation.test.ts` 验证重复准备、禁用 pass 和失败隔离。

验收：`defuddle.ts` 不再拥有具体准备算法，只调用 `prepareDocument`。

