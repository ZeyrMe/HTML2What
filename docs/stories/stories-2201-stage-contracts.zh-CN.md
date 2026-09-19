# RFC-2201 Stories：五阶段数据契约

父 RFC：[RFC-2201](../rfc/rfc-2201-stage-contracts.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`Defuddle.parseInternal`、`findMainContent`、`elements/*`、`removals/*`、`standardizeContent`、`markdown.ts`。目标边界：`src/core/pipeline/contracts.ts` 只定义 ports。

## Story A：定义阶段标称类型

交付：为 find/recover/filter/normalize/export 定义不同 input/result brand、payload 与 stage diagnostics；P2 payload 可包现有 DomElement。

测试：新增 `tests/unit/stage-contracts.test-d.ts` 或等价类型测试，证明不能跳阶段、混传结果或构造缺字段结果。

验收：contracts DOM 实现无关，不导入任何具体阶段实现。

## Story B：为现有步骤建立阶段 facade

交付：新增 `src/stages/{find,recover,filter,normalize}/index.ts`，分别包装当前函数，先不搬算法、不改顺序。

测试：新增 `tests/contract/stage-facades.test.ts`，用小型 DOM 分别调用四阶段并断言输入所有权与输出 brand；双 DOM 后端运行。

验收：facade 只依赖本阶段现有模块；全量 fixture 零 diff。

## Story C：收敛 extractor 双路径适配

交付：为 `contentSelector` 与 `contentHtml` 建立显式 legacy source adapter，使两者都产出阶段输入；仍保留历史差异并记录诊断。

测试：新增 `tests/integration/extractor-stage-contracts.test.ts`，各覆盖一条 selector/html 路径及失败回退；运行 extractor XSS/attributes 回归。

验收：orchestrator 之外不再直接重入完整旧管线。

