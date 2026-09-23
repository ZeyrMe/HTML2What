# RFC-5103：Markdown 兼容门禁与例外流程

状态：`superseded`  | 父 PRD：[P5.1](../prd/p5-1-compatible-markdown.zh-CN.md)  | 替代 RFC：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-5102

Story 拆分：[A/B/C 与测试计划](../stories/stories-5103-markdown-compatibility-freeze.zh-CN.md)

## 决策摘要

定义“兼容”的可验证含义：legacy flavor 对基线 corpus 默认字节级一致；任何差异必须分类、解释、单独批准并提供迁移说明。

> 历史决策：本兼容冻结和 209 fixture baseline 仅作为旧产品证据保留；硬分叉产品改用 RFC-6101 Story A/C 的新 golden 和新 contract。

## 提案

- diff 分类：纯序列化、语义等价、缺陷修复、破坏性变化。
- 默认门禁只接受零 diff；allowlist 条目包含 fixture、原因、RFC 和到期条件。
- 新 fixture 更新使用显式命令，不在测试中自动写入。
- 除最终 Markdown 外，同时比较 Profile 和 exporter diagnostics。
- compatibility report 作为 CI artifact 输出汇总，不包含敏感全文。

## 备选方案

- 使用 Markdown reparse 后 AST 等价代替字节一致：可作辅助，但不能替代 legacy 保证。
- 批量更新 golden：拒绝。

## 验收

- CI 能阻止未登记差异和缺失 expected。
- allowlist schema、审核人和清理流程明确。
- 从干净 checkout 可复现报告。

## 开放问题

- legacy flavor 的长期支持期限应在 NPM 版本策略中确定。

## 实施验收（2026-09-22）

- Story A/B/C 已实现：只读 baseline manifest、fail-closed diff classifier/allowlist，以及隐私受限的 CI compatibility report。
- baseline 已校验为 `209` 个 fixture、`209` 个 expected；manifest 生成与校验不写入 `tests/expected/**`，并拒绝缺失、孤立、路径越界、未知字段和 symlink 写入目标。
- linkedom 与 `DOM=jsdom` 的 RFC-5103 专项测试均通过 `30/30`（Story A `12`、Story B `11`、Story C `7`）。
- clean compatibility report 四类 diff（markdown/profile/diagnostics/fixture）均为 `0`，退出码为 `0`；报告不包含 hash、正文、allowlist 原因全文、秘密、绝对路径或时间戳。
- RFC-5103 的三个验收条件均满足；legacy Markdown 兼容差异现由该门禁和显式 allowlist 管理。
