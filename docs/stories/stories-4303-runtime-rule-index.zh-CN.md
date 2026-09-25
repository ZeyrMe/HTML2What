# RFC-4303 Stories：运行时规则索引

父 RFC：[RFC-4303](../rfc/rfc-4303-runtime-rule-index.zh-CN.md)  | 顺序：A -> B -> C

历史锚点：`ExtractorRegistry.findExtractor`、常量 selector 全量扫描。目标边界记录：纯索引在 `src/rules/runtime/`，DOM probe 通过 port 注入。

当前命运：`deferred`（父 RFC 当前未按 RFC-6201 新边界重新验收）。以下 Story 仅保留局部代码与测试的历史证据，不构成当前 RFC 完成证明：

- Story A：已实现（`src/rules/runtime/url-index.ts`、`parse-url.ts` + `tests/unit/rule-url-index.test.ts`）。
- Story B：已实现（`src/rules/runtime/dom-index.ts`、`specificity.ts`、`dom-probe-contracts.ts` + `tests/contract/rule-dom-index.test.ts`，双 DOM 后端）。
- Story C：已实现（`src/rules/runtime/match-explanation.ts`、`rule-index-cache.ts`、`rule-index-performance.ts` + `tests/unit/rule-index-cache.test.ts`、`tests/unit/rule-index-performance.test.ts`）。
- 运行时索引尚未按 RFC-6201 的新 Source contract 接入生产编排（`ExtractorRegistry.findExtractor` 仍是实际选择路径；外部 rule-package loader 与生产调用者缺失）。父 RFC 仍为 `deferred`；下游 family 文档不因这些局部 Story 记录而升级为 `implemented`。RFC-4401 已 `superseded`，其余家族 RFC 仍按审计矩阵等待重基线。

## Story A：实现 URL 候选索引

交付：按 exact host/suffix/path prefix/受限 pattern 建索引，返回稳定候选与解释。

测试：新增 `tests/unit/rule-url-index.test.ts`，覆盖子域、路径边界、国际域名、无匹配和平局。

验收：查找不访问 DOM。

## Story B：实现 DOM probe 与 specificity

交付：聚合候选 DOM selectors，以最少 query 得到证据；版本化 specificity 公式排序。

测试：新增 `tests/contract/rule-dom-index.test.ts`，双 DOM 覆盖证据合并、排除、priority 和稳定 tie-break。

验收：不为每条规则重复全树扫描。

## Story C：加入解释、缓存与性能门禁

交付：输出 match explanation；cache key 含 rules hash/effective URL/document identity，文档变更不错误复用。

测试：新增 `tests/unit/rule-index-cache.test.ts` 与 perf case，覆盖 invalidation、规则规模增长和候选缩减率。

验收：性能报告可复现，缓存不跨 Document 泄漏。
