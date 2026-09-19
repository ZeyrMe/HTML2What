# RFC-5304：发布门禁、许可证与供应链治理

状态：`proposed`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 依赖：RFC-5302、RFC-5303、RFC-5103、RFC-5202 至 RFC-5204

Story 拆分：[A/B/C 与测试计划](../stories/stories-5304-release-governance.zh-CN.md)

## 决策摘要

NPM 发布必须经过可复现构建、测试矩阵、包内容、许可证、依赖和兼容报告门禁。Defuddle 来源与 MIT attribution 是发布必需项，不是发布后补文档。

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

## 开放问题

- 首版发布组织、包名和签名基础设施应在真正发布前单独确认。
