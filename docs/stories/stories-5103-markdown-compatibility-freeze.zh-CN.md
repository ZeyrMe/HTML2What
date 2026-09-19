# RFC-5103 Stories：Markdown 兼容门禁

父 RFC：[RFC-5103](../rfc/rfc-5103-markdown-compatibility-freeze.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`tests/fixtures.test.ts` 会消费 expected；缺失 baseline 行为需收紧。目标边界：`tests/harness/compatibility/` 与 CI scripts。

## Story A：建立只读 baseline manifest

交付：记录 fixture/expected/profile/diagnostic hash，测试缺 expected 时失败，更新使用显式命令。

测试：新增 `tests/unit/baseline-manifest.test.ts`，覆盖缺文件、额外 expected、hash 变化和稳定排序。

验收：普通测试永不写文件。

## Story B：实现 diff 分类与 allowlist

交付：分类 byte/semantic/defect/breaking diff；allowlist 必须包含 RFC、原因、审核和到期条件。

测试：新增 `tests/unit/compatibility-diff.test.ts`，覆盖每类差异、过期/无 RFC allowlist 拒绝。

验收：AST 等价不能自动替代 legacy 字节兼容。

## Story C：接入 CI compatibility report

交付：CI 输出 Profile/Markdown/diagnostics 汇总，未登记差异失败，正文只显示截断摘要。

测试：新增 `tests/integration/compatibility-report.test.ts`，模拟 clean/diff/allowed/secret 输入。

验收：干净 checkout 可复现，报告不修改 golden。

