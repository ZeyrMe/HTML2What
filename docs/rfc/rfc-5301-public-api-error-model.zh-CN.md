# RFC-5301：公共 read/exportDocument API 与错误模型

状态：`deferred`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 新边界：[RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)  | 依赖：RFC-5101

Story 拆分：[A/B/C 与测试计划](../stories/stories-5301-public-api-error-model.zh-CN.md)

## 决策摘要

公共 API 以 `read(input, options)` 返回 Document Profile，以 `exportDocument(profile, options)` 返回导出结果。预期失败使用结构化 result/error，编程错误才抛异常。

## 提案

- `read` 默认 async，以容纳 source adapter；纯 DOM 路径仍可快速完成。
- 输入错误、source 失败、Profile validation 和 export unsupported 有稳定错误 code。
- diagnostics 与 error 分开：有损成功仍可返回文档。
- 公共 API 不暴露内部 orchestrator、registry 可变对象或文件路径。
- 历史提案：`Defuddle` 旧 API 曾计划通过单独 compatibility entry 保留一个迁移期。该兼容交付已被 [RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md) 废弃：硬分叉后不提供 compat entry，旧 API 不再是公共面承诺。

## 备选方案

- 所有失败都 throw：拒绝，不适合部分恢复。
- 同时长期维护多个等价 read API：拒绝，增加兼容负担。

## 验收

- TypeScript 与 JavaScript 示例覆盖成功、有损成功、可恢复和终止失败。
- API 可在 Node 和浏览器入口运行，不要求扩展环境。
- 历史验收项（已废弃）："旧 API 迁移适配有弃用诊断和文档"——compat entry 未在硬分叉后交付，由 RFC-6101 的 `read`/`exportDocument` 单一公共面替代。

## 实现与独立验收证据

> 以下为硬分叉前的历史验收记录；其中提到的 legacy UMD 入口（`index.ts`/`index.full.ts`）、`compat` exports 与旧 Defuddle 契约已在 P6.1/RFC-6101 中删除，现役公共面仅剩 `read` / `exportDocument` 与 root/browser/node 入口。

- `src/api/contracts.ts`、`errors.ts` 定义冻结的 Profile、Result union、诊断和闭集错误码；预期失败不抛异常，失败结果不携带 `output`。（历史：早期实现位于 `src/public/contracts.ts`/`errors.ts`，该路径已删除。）
- `src/api/node.ts` 负责 Node 字符串输入的 linkedom adapter；`src/api/browser.ts` 只接受标准 `Document` 或注入的 `parseHtml`，不依赖 Node parser。（历史：早期实现在 `src/public/node.ts`/`src/public/browser.ts`，legacy UMD `index.ts`/`index.full.ts` 当时仍保持旧 Defuddle 契约，以避免把 exporter registry 带入浏览器包；该入口已删。）
- `tests/contract/public-api-runtime.test.ts` 覆盖 Node read/export、lossy 结果、Profile/options/format 失败、异常信息隔离，以及 browser adapter 注入 parser；`public-api-types.test-d.ts` 覆盖 union narrowing 和公开类型。
- 主线程独立验收（历史基线，硬分叉前）：linkedom 与 JSDOM 各 `152 files / 1294 tests`；`npm run build`、`npm run size`、`npm run typecheck`、`lint:types`、`lint:behaviors`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml` 全部通过；release drill 重新生成证据后 root/full/node 入口 smoke 通过（当时的入口集合含 full，现役集合见 RFC-5302）。
- 包级 root/browser/node exports 与 ESM/CJS 产物属于后续 RFC-5302；compat/full 与 legacy UMD named exports 已不再承诺（见上）。现役入口为 root/browser/node，仅暴露 `read` / `exportDocument`（RFC-6101/RFC-6201 边界）。

## 开放问题

- Result union 与异常边界的最终 TypeScript 形态，需要通过调用者原型验证易用性。
