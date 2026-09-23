# RFC-3103：Profile validator、错误路径与 schema 版本

状态：`deferred`  | 父 PRD：[P3.1](../prd/p3-1-profile-schema.zh-CN.md)  | 依赖：RFC-3102

Story 拆分：[A/B/C 与测试计划](../stories/stories-3103-profile-validator-versioning.zh-CN.md)

## 决策摘要

所有公开 Profile 必须通过同一 runtime validator。错误使用稳定 code 和 JSON Pointer 风格路径；Profile 顶层携带 schema version。

## 提案

- TypeScript 类型从单一 schema 来源派生或有一致性测试，避免手写两套漂移。
- validator 默认 fail closed：非法 kind、属性、URL、嵌套和引用不静默修复。
- canonicalizer 可以在验证前执行明确修复，但必须产生诊断。
- schema version 表示数据契约，不等同于 NPM 包版本。
- validator 是纯函数，不访问 DOM、网络、规则或 exporter。

## 备选方案

- 只依赖 TypeScript：拒绝，JSON、插件边界和 JS 调用者没有运行时保证。
- validator 自动删除非法字段：拒绝，会掩盖 handler 缺陷。

## 验收

- fuzz/属性测试覆盖递归深度、非法 URL、重复 ID 和错误嵌套。
- 错误 code/path 顺序稳定，可做 golden。
- linkedom/JSDOM 生成的同义 Profile 验证结果一致。

## 开放问题

- 选择轻量 schema 库还是项目内编译 validator，以 bundle 测量和错误质量实验决定。
