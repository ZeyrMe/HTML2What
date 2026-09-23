# RFC-4303：运行时规则索引、特异性与解释

状态：`in-progress`  | 父 PRD：[P4.3](../prd/p4-3-rule-compiler.zh-CN.md)  | 依赖：RFC-4302、RFC-4203

Story 拆分：[A/B/C 与测试计划](../stories/stories-4303-runtime-rule-index.zh-CN.md)

## 决策摘要

编译产物按 URL host/path 与 DOM 指纹建立索引，运行时先廉价缩小候选，再执行精确匹配。排序依据显式可解释，规则包顺序只作最终 tie-break。

## 提案

- URL 索引支持 exact host、suffix、path prefix 和受限 pattern。
- DOM probe 聚合 selector 检查，避免每条规则全树扫描。
- specificity 由 URL 精度、DOM 证据和显式 priority 组成，公式版本化。
- excludes/overrides 在排序前应用，并生成 match explanation。
- cache key 包含 compiled rules hash 和 effective URL，不跨不同 Document 复用 DOM 命中。

## 备选方案

- 顺序遍历全部规则：小规模可用但不利于解释与扩展。
- 站点规则硬编码 if/else：拒绝，回到当前结构债务。

## 验收

- 候选缩减、排序、排除、平局和 cache invalidation 有测试。
- corpus 上结果与顺序可复现，并记录匹配解释。
- 性能基准不因规则数量线性退化到全 DOM 扫描。

## 开放问题

- specificity 公式的权重需用冲突 corpus 校准，accepted 前必须固定首版规则。
