# RFC-3201：Profile 行为表与变更治理

状态：`deferred`  | 父 PRD：[P3.2](../prd/p3-2-canonicalization.zh-CN.md)  | 依赖：RFC-3101

Story 拆分：[A/B/C 与测试计划](../stories/stories-3201-profile-behavior-registry.zh-CN.md)

## 决策摘要

建立机器可检查的行为 registry，并由文档表投影给评审者。每个行为绑定输入证据、Profile kind、允许字段、HTML/AST 投影、fallback 和测试。

## 提案

- 行为 ID 稳定且不复用；废弃行为保留迁移记录。
- 新行为必须证明对应真实文档生态语义，不为单个站点结构创造 kind。
- CI 检查 schema kind、行为条目、validator 和 exporter capability 是否齐全。
- handler 只能产出 registry 声明过的行为。

## 备选方案

- 仅维护 Markdown 表格：拒绝，容易与代码漂移。
- 直接从 handler 自动推断行为：拒绝，无法提前评审语义边界。

## 验收

- 初始所有 Profile kind 都有 registry 条目和至少一个 fixture。
- 缺 exporter fallback 或 validator 规则时构建失败。
- 生成的人类可读行为表稳定可 diff。

## 开放问题

- registry 用 TypeScript 常量还是 JSON schema 附加元数据；以类型推导和包体积决定。
