# RFC-5301：公共 read/exportDocument API 与错误模型

状态：`proposed`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 依赖：RFC-5101

Story 拆分：[A/B/C 与测试计划](../stories/stories-5301-public-api-error-model.zh-CN.md)

## 决策摘要

公共 API 以 `read(input, options)` 返回 Document Profile，以 `exportDocument(profile, options)` 返回导出结果。预期失败使用结构化 result/error，编程错误才抛异常。

## 提案

- `read` 默认 async，以容纳 source adapter；纯 DOM 路径仍可快速完成。
- 输入错误、source 失败、Profile validation 和 export unsupported 有稳定错误 code。
- diagnostics 与 error 分开：有损成功仍可返回文档。
- `Defuddle` 旧 API 通过单独 compatibility entry 保留一个迁移期。
- 公共 API 不暴露内部 orchestrator、registry 可变对象或文件路径。

## 备选方案

- 所有失败都 throw：拒绝，不适合部分恢复。
- 同时长期维护多个等价 read API：拒绝，增加兼容负担。

## 验收

- TypeScript 与 JavaScript 示例覆盖成功、有损成功、可恢复和终止失败。
- API 可在 Node 和浏览器入口运行，不要求扩展环境。
- 旧 API 迁移适配有弃用诊断和文档。

## 开放问题

- Result union 与异常边界的最终 TypeScript 形态，需要通过调用者原型验证易用性。
