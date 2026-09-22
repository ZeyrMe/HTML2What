# RFC-5302 Stories：包布局与构建目标

父 RFC：[RFC-5302](../rfc/rfc-5302-package-layout-build-targets.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`package.json` exports、Webpack、三份 tsconfig、`index*`/`node.ts`。目标边界：只公开根与批准子入口。

## Story A：确定 exports map 与内部封装（`implemented`）

交付：定义 root/browser/node/compat exports 和 types；禁止 `src/*` 深层路径，更新 public barrel。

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

补充（短范围收尾）：`scripts/release/release-drill.mjs` 的入口检查改为通过安装后的 package exports 验证：root/browser/node 校验命名导出 `read`/`exportDocument`，compat/full 校验 legacy `default`；在 `--omit=optional` 的离线安装下，node/browser 仅做导入与命名导出检查（不触发被省略的 linkedom/turndown），报告的 entrypoint ID 必须包含 `.`、`./browser`、`./node`、`./compat`、`./full`。

独立验收：`tests/contract/package-exports.test.ts`、`tests/integration/build-targets.test.ts`、`tests/integration/package-smoke.test.ts` 及 release smoke/drill 均通过；Node 与 JSDOM 全量回归均为 `155 files / 1303 tests`。
