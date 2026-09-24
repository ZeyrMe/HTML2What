# RFC-5302：NPM exports、类型与运行环境矩阵

状态：`deferred`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 新边界：[RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)  | 依赖：RFC-5301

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
- exports map 中不存在未文档化内部入口。发布演练（`scripts/release/release-drill.mjs`）在 `--omit=optional` 离线安装下验证 root/browser/node/hardfork 的命名导出 `read`/`exportDocument`，入口 ID 覆盖 `.`、`./browser`、`./node`、`./hardfork`（现役集合，见 `scripts/release/lib/entrypoints.mjs` 与 [RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)）。历史版本曾验收 compat/full 的 legacy `default`，该入口已被硬分叉删除。
- 包体积和运行时依赖有基线门禁。

## 开放问题

- 已解决：最低 Node 版本为 `>=20`；现有消费矩阵要求保留 CJS 条件；DOM parser 作为 Node optional dependency 或 browser `parseHtml` 注入端口提供，不声明 peer dependency。

## 实现证据

- `package.json` 现役公开 `.`, `./browser`, `./node`, `./hardfork`，并为每个入口声明运行时、类型与 CJS 条件；未公开 `src/*`、`dist/*` 深层路径，也不含 compat/full（已由 RFC-6101 删除）。
- `src/browser.ts` 与 `src/node.ts` 输出稳定的 `read` / `exportDocument` named API；历史版本曾通过 compat/full 保留 legacy UMD default class，现役包不再包含任何 legacy 入口。
- `webpack` 与 Node TypeScript 构建生成 `.js`、`.d.ts`、`.js.map`；`check-pack` 强制 attribution 且拒绝内部目录进入 tarball。
- 主线程独立验收：`npm run build`、`npm run size`、`npm run typecheck`、`npm run lint:types`、`npm run lint:behaviors`、`npm run lint:boundaries`、`npm run lint:module-boundaries`、`npm run lint:innerhtml`、`npm test`、`npm run test:jsdom`、`npm run release:pack`、`npm run release:drill -- --write`，以及 RFC-5302 三份契约/集成测试全部通过。
