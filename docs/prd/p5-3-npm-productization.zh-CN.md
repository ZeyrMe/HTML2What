# P5.3 NPM 引擎产品化

状态：`deferred`  | 依赖：RFC-6201 Public API/Exporter contract；P5.1 已 superseded，P5.2 暂停  | 类型：新产品发布准备

子 RFC：[RFC-5301](../rfc/rfc-5301-public-api-error-model.zh-CN.md)、[RFC-5302](../rfc/rfc-5302-package-layout-build-targets.zh-CN.md)、[RFC-5303](../rfc/rfc-5303-version-compatibility-policy.zh-CN.md)、[RFC-5304](../rfc/rfc-5304-release-governance.zh-CN.md)

## 目标

把引擎从仓库内部实现变成可被 Node、CLI、服务端和未来浏览器扩展使用的 NPM 产品，提供稳定的 `read()` 与 `export()` 公共 API、类型、构建产物和版本策略。

## 公共 API 草案

```ts
const document = await read(input, options)
const output = exportDocument(document, { format: 'gfm' })
```

公共 API 必须返回可验证 Profile 或结构化失败；内部 `src/core`、`handlers`、`rules`、`exporters` 的文件路径不构成兼容承诺。

## 发布要求

- ESM/CJS（若仍有必要）入口、浏览器可用 bundle 和完整 `.d.ts`。
- 明确运行时依赖、可选依赖、bundle size 和 Node/browser 支持矩阵。
- 语义版本化；Profile 行为和 handler ABI 的破坏性变化必须升级 major 或提供迁移层。
- 保留 Defuddle MIT attribution、冻结 commit 和移植修复记录。
- 发布包不包含 `chrome.*`、扩展 UI、storage 或远程可执行规则。

## 验收标准

1. 从干净临时项目安装包后，可在 Node 中读取 HTML 并导出至少一种格式。
2. 类型声明覆盖输入、Profile、诊断、exporter 和错误结果。
3. 包内容检查通过许可证、依赖、bundle size 和安全门禁。
4. README、API 文档、迁移指南和版本兼容范围齐全。
5. 未来扩展只需依赖公开 API，不需要导入内部路径。

## 明确不做

本 PRD 不创建浏览器扩展，不实现 popup、picker、权限申请、storage、订阅更新或规则下载。那些内容属于独立的 `html2what-extension` 项目和后续 PRD。

## 实现与独立验收证据

- RFC-5301/5302/5303/5304 的公共 API、rule-package runtime loader、exports/build、兼容策略和发布演练均已完成独立验收；P5.3 仍受 P5.1/P5.2 前置 PRD 的依赖链约束。
- 发布门禁覆盖 attribution、MIT license、生产依赖许可证、SPDX SBOM、固定 Node toolchain、双 DOM 回归、fixture/golden diff、bundle size、tarball 内容、clean-install、compatibility report 与离线 release drill。
- 主线程独立验收：RFC-5304 专属测试、Node/JSDOM 全量 `166 files / 1368 tests`，构建、typecheck、全部类型/行为/边界 lint、pack、clean-install smoke、pipeline dry-run 和 release drill 均通过；正式发布仅允许由 tag workflow 执行并生成 provenance attestation。

## 状态说明（2026-09-24）

公共 API、构建、外部 rule-package loader 和发布工具均已可运行并有独立证据，但旧 P5.1/P5.2 依赖链已漂移。发布和 package 事实保留，父级验收暂缓，待 RFC-6201 完成后再以 hard-fork exports、canonical Profile 和 release smoke 重新收口。
