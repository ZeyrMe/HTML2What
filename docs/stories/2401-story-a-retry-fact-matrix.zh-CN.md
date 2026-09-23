# RFC-2401 Story A：legacy retry 事实矩阵（冻结）

状态：`superseded`。本矩阵仅保留为历史迁移证据；硬分叉不再要求复现 legacy retry 语义。

来源：`Defuddle.parse()`（`src/defuddle.ts`）逐行核对；策略数据见 `src/core/pipeline/attempt-policy.ts`（`ATTEMPT_POLICY_RULES`）。门禁分类清单已在 [RFC-2401 门禁分类](../rfc/rfc-2401-engine-takeover-and-legacy-retirement.zh-CN.md) 登记，此处不重复。

| 规则 | 触发 | override | 接受条件 | 备注 |
|---|---|---|---|---|
| partial-selector | `wordCount < 200` | `removePartialSelectors: false` | `retry.wordCount > 当前 * 2` | 首次 parse 之后 |
| hidden | `wordCount < 50`（可能已被上一条更新） | `removeHiddenElements: false` | `> 当前 * 2` | |
| hidden-selector | 同上 hidden 分支内，且存在最大隐藏子树 selector | `removeHiddenElements: false` + `removePartialSelectors: false` + `contentSelector` | `wordCount > 当前` 或（`wordCount > max(20, 当前*0.7)` 且 `content.length < 当前.content.length`） | contentSelector 由 `findLargestHiddenContentSelector()` 产生 |
| index | `wordCount < 50`（重新检查更新后的结果） | `removeLowScoring: false` + `removePartialSelectors: false` + `removeContentPatterns: false` | `wordCount > 当前` | |
| schema-org | 无 wordCount 前提；schema 文本词数 `> 当前 * 1.5` | `contentSelector`（由 sanitized clone 上的 schema 文本匹配产生） | 无条件接受（含"DOM 未命中时直接采用 schema 文本"的 fallback） | 在 sanitized working clone 上搜索，结束后恢复原 working doc |

语义要点（规则数据之外，use case 在 Story B 需保留）：

- 每条规则触发前都基于"上一次被接受后的最新结果"重新求值；`hidden-selector` 依赖 hidden 分支内部结果。
- schema-org 的两条 fallback：命中元素 → 以该元素 selector 重跑；未命中 → schema 文本经 sanitize 后直接作为 content。
- 逐条规则求值与接受判定均为纯函数（`shouldAttempt` / `acceptAttempt`），attempt 执行与 working clone 归属 Story B。
