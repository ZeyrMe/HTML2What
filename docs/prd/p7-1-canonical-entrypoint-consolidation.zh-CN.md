# P7.1 Canonical 公共入口收口

状态：`implemented`  | 依赖：P6.1、RFC-6201  | RFC：[RFC-7101](../rfc/rfc-7101-canonical-entrypoint-consolidation.zh-CN.md)

## 背景

`hard-fork` 是 2026-09-23 为硬分叉迁移临时引入的命名空间，不是最终产品概念。当前 root、browser、node 和 `./hardfork` 入口指向相同的新 API，同时仓库还保留一套不在 package exports 中的 `src/public` 实现，导致公共边界和生产路径重复。

## 目标

- 只保留一套 canonical `read` / `exportDocument` 公共实现。
- root、browser、node 入口直接使用 canonical 实现。
- 删除 `hard-fork` / `hardfork` 迁移命名空间和未发布的 `src/public` 重复层。
- 保持现有 read/export 行为、Profile、错误 union、golden 和发布构建不变。
- 让测试验证最终 package entry，而不是迁移目录的内部路径。

## 非目标

- 不在本 PRD 内重写 `ExtractionSession`、attempt policy 或五阶段算法。
- 不删除仍被 canonical runtime 使用的 stages、handlers、extractors、exporters。
- 不恢复任何兼容入口、旧 response 或旧 Markdown baseline。

## 完成标准

1. package exports 只包含最终产品入口，不含 `./hardfork`。
2. 生产 `src/` 不包含 `hard-fork`、`hardfork` 或 `public` 公共实现目录。
3. root/browser/node/CLI 共享同一套 canonical API 实现。
4. contract、Node/JSDOM、typecheck、build、release check 和 bundle size 全部通过。
5. 代码和文档不再把 `hard-fork` 描述为产品入口。

独立验收（2026-09-27）：已通过 typecheck、7 个定向契约/集成测试文件共 51 tests、golden/full-manifest 6 tests、build、lint 五项、release:check、size、git diff --check；未修改 tests/golden 期望值。
