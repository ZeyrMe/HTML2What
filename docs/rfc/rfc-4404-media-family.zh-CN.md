# RFC-4404：图片与媒体语义家族迁移

状态：`deferred`  | 父 PRD：[P4.4](../prd/p4-4-rule-handler-migration.zh-CN.md)  | 依赖：RFC-4401（superseded）

Story 拆分：[A/B/C 与测试计划](../stories/stories-4404-media-family.zh-CN.md)

## 决策摘要

在过滤前恢复 lazy image、`picture/srcset` 和 `noscript` 中的真实资源，规范为 image/figure/resource；选择策略确定且不修改 live DOM。

## 提案

- 候选 URL 来源按已验证属性、srcset、picture source、noscript 排序并记录 provenance。
- 相对 URL 在 source effective URL 上解析，危险 scheme 拒绝。
- `srcset` 保留候选或按明确策略选择，不依赖当前浏览器布局状态。
- figure/figcaption 与图片建立结构关联；重复资源由 resource registry 去重。
- tracking pixel、small image removal 仍属于 filter policy，不混入恢复 handler。

## 验收

- lazy/data-*、picture、srcset、noscript、相对 URL 和恶意 URL 有测试。
- 输入 DOM 不变，重复运行不重复图片。
- Profile/Markdown 结果与允许差异表一致。

## 开放问题

- 首版是否保存完整 srcset 候选，还是只保留规范主资源和 provenance。
