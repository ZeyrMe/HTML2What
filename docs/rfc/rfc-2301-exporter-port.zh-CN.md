# RFC-2301：Exporter port 与依赖方向

状态：`proposed`  | 父 PRD：[P2.3](../prd/p2-3-export-boundary.zh-CN.md)  | 依赖：RFC-2201

Story 拆分：[A/B/C 与测试计划](../stories/stories-2301-exporter-port.zh-CN.md)

## 决策摘要

建立 exporter port；exporter 只依赖 normalized content 和 export options。它不能访问 URL、网页 Document、find/filter、source adapter 或站点规则。

## 提案

- P2 暂用 `NormalizedHtml` 作为输入，P3/P5 迁移到 `DocumentProfile`。
- 结果同时携带 output、mediaType 和 exporter diagnostics。
- 通过 TypeScript project references 或依赖规则自动检查导入方向。
- exporter 配置只描述表达策略，不允许传入网页匹配规则。

## 备选方案

- 保持 `createMarkdownContent(document, url, options)`：拒绝，边界仍然泄漏网页上下文。
- 先引入统一 AST 再拆：推迟到 Profile 决策，不阻塞机械隔离。

## 验收

- exporter 可在不构造网页 Document 的单元测试中运行。
- 静态检查阻止 exporters 导入 rules/find/filter/source。
- 旧调用方经适配器输出不变。

## 开放问题

- P2 过渡输入是受限 HTML 字符串还是只读 DOM fragment；以最小零差异迁移实验决定。
