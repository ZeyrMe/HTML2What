# RFC-5302 Stories：包布局与构建目标

父 RFC：[RFC-5302](../rfc/rfc-5302-package-layout-build-targets.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`package.json` exports、构建配置、`node.ts`。目标边界：只公开根与批准子入口。现役 exports 为 `.`、`./browser`、`./node`；历史锚点中的 compat/full 入口、legacy default 与 `./hardfork` 入口（RFC-6101 新增、P7.1/RFC-7101 删除）均已删除。

## Story A：确定 exports map 与内部封装（`implemented`）

交付：定义 root/browser/node exports 和 types；禁止 `src/*` 深层路径，更新 public barrel。（历史版本曾包含 compat export，已由 RFC-6101 删除；`./hardfork` 入口由 RFC-6101 新增，后随 P7.1/RFC-7101 删除。）

测试：新增 `tests/contract/package-exports.test.ts`，覆盖允许/拒绝 import、ESM resolution 与类型路径。

验收：handlers/rules/internal core 不成为公共入口。

## Story B：统一构建目标与类型产物（`implemented`）

交付：按消费矩阵配置 ESM/browser/node，只有有证据时保留 CJS；所有入口生成 `.d.ts`/source map。

测试：新增 `tests/integration/build-targets.test.ts`，在临时项目执行 Node import、browser bundling、tsc consumer 和 tree-shaking。

验收：构建不依赖全局 DOM，bundle 门禁通过。

## Story C：验证 tarball 内容与 clean install（`implemented`）

交付：`npm pack` allowlist、license/attribution 文件和 install smoke script。

测试：新增 `tests/integration/package-smoke.test.ts`，从 tarball 安装，读取 HTML、导出格式、验证未发布内部 fixture。

验收：干净环境可复现，包内容快照稳定。

补充（短范围收尾，已被 RFC-6101 重基线）：`scripts/release/release-drill.mjs` 的入口检查现以 `scripts/release/lib/entrypoints.mjs` 的现役集合为准：root/browser/node 校验命名导出 `read`/`exportDocument`；在 `--omit=optional` 的离线安装下，node/browser 仅做导入与命名导出检查（不触发被省略的 linkedom/turndown），报告的 entrypoint ID 为 `.`、`./browser`、`./node`。历史版本曾检查 compat/full 的 legacy `default` 与 `./hardfork`，均已删除。

独立验收（历史记录，硬分叉前）：`tests/contract/package-exports.test.ts`、`tests/integration/build-targets.test.ts`、`tests/integration/package-smoke.test.ts` 及当时的 release smoke/drill 均通过，Node 与 JSDOM 全量回归为 `155 files / 1303 tests`。该数字属于硬分叉前基线，不代表当前测试计数；现役门禁以 [planning audit](../planning-audit-2026-09-24-contract-closeout.zh-CN.md) 为准。
