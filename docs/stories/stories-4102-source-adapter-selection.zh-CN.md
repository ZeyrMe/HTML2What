# RFC-4102 Stories：Source adapter 选择与回退

父 RFC：[RFC-4102](../rfc/rfc-4102-source-adapter-selection.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`extractor-registry.ts` URL mappings、`tryAsyncExtractor`、各 extractor `canExtractAsync/prefersAsync`。目标边界：`src/sources/selection/`。

## Story A：定义 probe 与 load result

交付：定义 SourceMatch specificity/requirements/explanation，以及 success/not-applicable/unauthorized/incomplete/failed load union。

测试：新增 `tests/unit/source-adapter-contracts.test.ts`，覆盖 union exhaustiveness、非法 result 和 cheap probe 不调用 transport。

验收：contract 无 DOM concrete type、无 fetch。

## Story B：实现确定性 adapter selector

交付：根据 specificity、priority 和稳定 ID 排序；DOM adapter 固定为最后 fallback，并输出解释。

测试：新增 `tests/unit/source-selector.test.ts`，覆盖平局、禁用、requirements 缺失和导入顺序不影响结果。

验收：selector 不加载内容、不访问网络。

## Story C：接入 completeness 回退与取消

交付：orchestrator 尝试选中 adapter，未授权/不完整/失败时回 DOM；传播 AbortSignal 和 typed diagnostic。

测试：新增 `tests/integration/source-fallback.test.ts`，覆盖五种结果、取消、DOM fallback，并复用 Reddit/feed async 路径测试。

验收：fallback 不重复后续阶段，纯 DOM 无能力时仍成功。

