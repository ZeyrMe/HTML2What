# RFC-5302：NPM exports、类型与运行环境矩阵

状态：`proposed`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 依赖：RFC-5301

Story 拆分：[A/B/C 与测试计划](../stories/stories-5302-package-layout-build-targets.zh-CN.md)

## 决策摘要

发布一个模块化单体包，公开稳定根入口和明确的 browser/node 子入口；内部 core/handlers/rules 文件不进入 exports map。构建目标以实测消费环境决定。

## 提案

- 优先 ESM；只有真实消费矩阵要求时才发布 CJS。
- 根入口导出公共类型、`read`、`exportDocument` 和内置格式。
- node/browser adapter 通过条件 exports 或显式子路径提供。
- `.d.ts`、source map、license 和 attribution 进入 tarball；测试与内部 fixture 不发布。
- CI 在干净临时项目测试 import、types、tree-shaking 和 browser bundle。

## 备选方案

- 将 handlers/exporters 分成多个包：首版拒绝，ABI 尚未稳定。
- 暴露 `src/*` 深层路径：拒绝，会把目录结构变成公共契约。

## 验收

- `npm pack` 内容快照、Node smoke、浏览器 bundle 和类型消费测试通过。
- exports map 中不存在未文档化内部入口。
- 包体积和运行时依赖有基线门禁。

## 开放问题

- 最低 Node 版本、CJS 必要性和 DOM peer dependency 由消费调查与原型决定。
