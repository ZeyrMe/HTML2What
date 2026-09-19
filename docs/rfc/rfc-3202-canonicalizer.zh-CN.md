# RFC-3202：DOM 到 Profile canonicalizer

状态：`proposed`  | 父 PRD：[P3.2](../prd/p3-2-canonicalization.zh-CN.md)  | 依赖：RFC-3201、RFC-3103

Story 拆分：[A/B/C 与测试计划](../stories/stories-3202-canonicalizer.zh-CN.md)

## 决策摘要

canonicalizer 只把过滤后的受保护 DOM 转成 Profile，不再寻找正文或执行站点匹配。转换按行为 registry 分派，并在读取语义后移除 DOM 指纹。

## 提案

- 采用显式 visitor，block/inline 上下文决定合法输出。
- class/id/data-* 只有映射到稳定字段（如 language、latex、callout type）时保留语义。
- 相邻文本合并、空节点处理、空白规则必须明确且可测试。
- Prism、highlight.js 等不同来源在此处之前已由 handler 标记为统一证据。
- canonicalizer 输出后立即运行 validator。

## 备选方案

- 先序列化 HTML 再重新 parse：拒绝，丢失内部保护标记和来源引用。
- exporter 各自理解 DOM：拒绝，会产生多套规范化行为。

## 验收

- 每个 registry 行为有 canonicalization fixture。
- 相同语义的多种 DOM 输入得到同一 Profile。
- canonicalizer 不导入 rules、source adapters 或 exporters。

## 开放问题

- whitespace canonicalization 是完全在此处完成，还是保留少量格式相关信息给 exporter。
