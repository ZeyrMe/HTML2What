# RFC-5304：发布门禁、许可证与供应链治理

状态：`implemented`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 新边界：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-5302、RFC-5202 至 RFC-5204

Story 拆分：[A/B/C 与测试计划](../stories/stories-5304-release-governance.zh-CN.md)

## 决策摘要

NPM 发布必须经过可复现构建、测试矩阵、包内容、许可证和依赖门禁。旧 compatibility report 已由硬分叉删除；Defuddle 来源与 MIT attribution 是发布必需项，不是发布后补文档。

## 提案

- 发布前执行 build、type、lint、安全、linkedom/JSDOM、fixture、bundle 和 clean-install smoke。
- `npm pack` tarball 与允许文件清单比较，生成 provenance/SBOM（工具能力允许时）。
- 锁定发布 Node/npm 版本并使用受保护的 NPM provenance/2FA 流程。
- `docs/attribution.md` 记录来源仓库、冻结 commit、许可证和主要变更。
- release notes 包含 Profile/handler/rule/exporter 兼容矩阵与已知降级。

## 备选方案

- 从开发机手工 `npm publish`：拒绝，无法复现和审计。
- 省略 fork attribution：拒绝，违反项目治理与许可证责任。

## 验收

- dry-run release 在临时 registry 或 tarball 消费测试通过。
- 缺 license/attribution、未解释 golden diff 或超 bundle 预算会阻止发布。
- 回滚、deprecate 和安全修复流程有文档演练。

## 实现与独立验收证据

- Story A 已由 `docs/attribution.md`、`scripts/release/check-metadata.mjs`、`scripts/release/check-pack.mjs` 和 `scripts/release/lib/{attribution,sbom}.mjs` 实现；缺失/非法 attribution、MIT license、lockfile 不同步、生产依赖许可证问题、SBOM 绝对路径和 tarball 内部目录均 fail-closed。
- Story B 已由 `scripts/release/pipeline.mjs`、`clean-install-smoke.mjs` 和 `.github/workflows/release.yml` 实现。固定顺序包含 toolchain、type/lint、安全边界、Node/JSDOM、fixture/golden、build/size、metadata、pack 与 clean install；失败短路，golden diff 在 dry-run 也阻断，pipeline 本身不 publish。旧 compatibility report 已按 RFC-6101 删除。
- Story C 已由 `scripts/release/release-drill.mjs` 与 `docs/release-runbook.md` 实现：离线 tarball sha512 复核、consumer exports 安装检查、严格低于候选版本的 rollback gate、篡改在安装前拒绝，以及 deprecate/rollback/emergency patch 责任边界。
- 主线程独立验收：发布 metadata/pipeline/drill 专属测试、Node/JSDOM 全量 `166 files / 1368 tests`；`npm run build`、`npm run typecheck`、全部类型/行为/边界 lint、`release:metadata`、`release:pack`、`release:pipeline -- --dry-run`、`release:drill -- --write` 均通过。
- `.github/workflows/release.yml` 只在 tag push 且 tag/version 匹配时进入发布；先执行 dry-run/execute pipeline 与 drill，再使用 `actions/attest@v4` 和 `npm publish --provenance`。本地脚本不执行 `npm publish`/`npm deprecate`。

以上证据证明发布治理脚本、演练及其新硬分叉入口矩阵已完成独立验收；RFC-5304 当前按 RFC-6101 新边界标记为 `implemented`。P5.3 父 PRD 的整体状态仍由规划审计单独决定，不回写旧 compatibility report 目标。

## 开放问题

- 首版发布组织、包名和签名基础设施明确延期到真正发布前的独立发布 RFC；当前 RFC 只约束可复现门禁和不发布本身的演练。
