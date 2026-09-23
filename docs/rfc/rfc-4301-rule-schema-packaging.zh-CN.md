# RFC-4301：声明式规则 schema 与规则包清单

状态：`in-progress`  | 父 PRD：[P4.3](../prd/p4-3-rule-compiler.zh-CN.md)  | 依赖：RFC-4201

Story 拆分：[A/B/C 与测试计划](../stories/stories-4301-rule-schema-packaging.zh-CN.md)

## 决策摘要

规则只包含 match、selectors、handler reference、参数、优先级和排除关系。规则包有 manifest、引擎兼容范围和内容 hash，不包含脚本或动态模块。

## 提案

- match 轴分 URL 与 DOM，二者可组合；不增加 `level` 字段。
- selector 语法首版只支持项目明确验证的 CSS/ABP 子集。
- handler reference 包含 ID 和兼容 version，params 受 handler schema 约束。
- manifest 声明包 ID、版本、目标引擎范围、规则文件和 hash。
- 官方规则与 handler 随引擎原子发布；外部包只能引用已有 handler。

## 备选方案

- 规则内嵌 JavaScript 表达式：拒绝。
- 将全局/生态/平台/站点写成运行时层级：拒绝，只作为目录组织标签。

## 验收

- schema 正反例覆盖 URL、DOM、selector、params 和 manifest。
- 序列化结果确定且可签名/hash。
- 未知字段默认拒绝，防止拼写错误静默生效。

## 开放问题

- 外部包签名和更新机制属于未来宿主项目；本 RFC 仅保留可验证 hash 字段。
