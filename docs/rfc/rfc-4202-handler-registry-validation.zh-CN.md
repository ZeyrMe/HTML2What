# RFC-4202：Handler registry、版本与依赖图

状态：`proposed`  | 父 PRD：[P4.2](../prd/p4-2-handler-registry.zh-CN.md)  | 依赖：RFC-4201

Story 拆分：[A/B/C 与测试计划](../stories/stories-4202-handler-registry-validation.zh-CN.md)

## 决策摘要

官方 handler 在构建时注册成不可变 registry。构建器验证唯一 ID、ABI 版本、参数 schema、显式依赖和循环；运行时不动态加载代码。

## 提案

- ID 使用稳定命名空间，删除后不得用于不同语义。
- handler version 表示行为/参数契约，不等同于包版本。
- 依赖按 ID 与兼容范围声明，registry 生成拓扑顺序。
- rule compiler 只绑定 registry 中存在且版本兼容的 handler。
- registry manifest 可序列化供诊断和规则包兼容检查。

## 备选方案

- 运行时 Map 随意注册：拒绝，顺序和供应链不可控。
- 所有 handler 共用引擎版本且无独立版本：拒绝，外部规则无法声明精确兼容。

## 验收

- 重复 ID、未知依赖、循环和不兼容版本构建失败。
- manifest 顺序稳定、可 hash。
- production bundle 不含动态代码加载入口。

## 开放问题

- handler version 使用精简 SemVer 还是整数 ABI revision。
