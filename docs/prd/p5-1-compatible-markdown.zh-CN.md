# P5.1 兼容 Markdown exporter

状态：`in-progress`  | 依赖：P3.1、P4.4  | 类型：产品边界

子 RFC：[RFC-5101](../rfc/rfc-5101-exporter-contract.zh-CN.md)、[RFC-5102](../rfc/rfc-5102-legacy-markdown-renderer.zh-CN.md)、[RFC-5103](../rfc/rfc-5103-markdown-compatibility-freeze.zh-CN.md)

## 目标

把当前 Markdown 行为正式冻结为第一个独立 exporter。它的首要目标是兼容已有使用者和 fixture，而不是一次性追求最漂亮的 Markdown。

## 输入输出

- 输入：经过 validator 的 Document Profile。
- 输出：Markdown 字符串及 exporter diagnostics。
- 配置：换行、frontmatter、链接、图片和数学的兼容选项必须有版本化默认值。

## 行为要求

- 不访问 DOM、URL、规则 registry、source adapter。
- 每个 Profile kind 有明确映射或 fallback。
- 现有空白、转义和列表策略通过 golden 锁定。
- 不能因某个 exporter 不支持结构而静默删除正文。

## 验收标准

1. 现有 209 个 Markdown golden 在兼容模式下零 diff。
2. exporter 可在 Node 中脱离 DOM 独立运行。
3. Profile validator 拒绝的输入不会被 exporter 兜底接受。
4. 失败与降级统计可按 kind 查询。

## 实施验收（2026-09-22）

- RFC-5101、RFC-5102、RFC-5103 均已实现并完成独立验收。
- 209 个 Markdown fixture golden 零 diff；compatibility baseline/report 已纳入 fail-closed 门禁。
- exporter 可脱离 DOM 在 Node 中运行，Profile validator 拒绝的输入不会被 exporter 接受，失败与降级诊断保持结构化输出。

## 状态说明（2026-09-23）

兼容 Markdown exporter 的代码、测试和 RFC-5101/5102/5103 证据已具备；但 P3.1 与 P4.4 仍处于 `planned`，因此本 PRD 不能越过依赖链标记为 `accepted`。当前状态表示产品化桥接已落地，阶段验收仍需待前置 PRD 正式收口后重审。
