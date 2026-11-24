# 发布 Runbook：Deprecate、回滚与紧急补丁

状态：`active` ｜ RFC：[RFC-5304](rfc/rfc-5304-release-governance.zh-CN.md) ｜ Story：C

本 runbook 描述 `html2what-engine` 包的降级、回滚与紧急补丁流程，以及责任边界。**正式发布只发生在 tag workflow（`.github/workflows/release.yml`）中**；本仓库中的任何脚本（包括 `scripts/release/release-drill.mjs`）都不会执行 `npm publish` 或 `npm deprecate`。

包名已独立，版本暂沿用上游基线；本地演练不证明 registry 已存在候选或回滚版本。首次正式发布前，owner 必须确认包名可用、发布权限及目标版本。

Golden 门禁必须指定已审阅的基准提交：本地使用 `npm run release:pipeline -- --golden-base <approved-commit>`，tag workflow 使用仓库变量 `GOLDEN_BASE_REF`。首次发布可选择本轮已验收且 golden 未变的 `25ab2a6c574b`；后续由 owner 更新到已审阅的发布提交。基准缺失、不可解析或 Git 检查失败均阻止发布。检查覆盖基准之后已经提交的差异和工作区差异；变更说明仍放在 `docs/generated/release/golden-explanations.json`。CI 使用 PR base / push before 作为比较基准。

## 演练（drill）

```bash
npm run release:drill                          # 完整离线演练，并写入 docs/generated/release/drill-report.json
node scripts/release/release-drill.mjs --simulate-tamper     # 篡改注入：必须在安装前失败并返回非零
node scripts/release/release-drill.mjs --rollback-target 0.19.3   # 显式回滚目标（必须严格低于候选版本）
```

- 演练完全离线：`npm pack --ignore-scripts` + consumer 安装使用 `--offline --ignore-scripts --no-audit --no-fund --omit=optional`。运行前需在本机先执行过 `npm ci`（预热 npm cache）。
- `docs/generated/release/drill-report.json` 是**演练证据，不是真实发布记录**：无绝对路径、无时间戳、键序固定（同树两次运行字节一致）。
- 任何步骤失败都 fail-closed：跳过后续步骤并以非零退出；临时目录在 `finally` 中清理。

## 责任边界

| 角色 | 职责 |
| --- | --- |
| Release owner | 触发/中止发布；确认 pipeline、drill、golden-diff 门禁全部通过；紧急补丁的发起人 |
| Package owner | 唯一持有 npm 2FA 凭据与发布权限的角色；执行 deprecate/publish 类命令；维护 npm provenance |
| Security owner | 安全缺陷的定级与 sign-off；紧急补丁未经其 sign-off 不得发布 |

发布/回滚决策要求 **release owner + package owner** 双方确认；安全事件额外要求 **security owner** sign-off。

## Deprecate（弃用某个已发布版本）

1. Release owner 确认需要弃用的版本与理由（行为回归、误发布、安全问题）。
2. Package owner 执行（仅此角色可执行）：
   ```bash
   npm deprecate html2what-engine@<version> "<原因 + 推荐替代版本>"
   ```
3. 在 GitHub 创建（或更新）release notes，标注弃用版本与替代版本。
4. 注意：`npm deprecate` 不可逆为“未弃用”前需再次 `npm deprecate html2what-engine@<version> ""` 清除消息；被弃用的版本仍可安装，因此必须同时给出推荐版本。

## Rollback（回滚）

回滚目标必须满足（drill 的 rollback gate 强制校验，fail-closed）：

- 合法 semver；
- **严格低于**当前候选版本（等于、高于或非法值一律失败）；
- 演练默认值为候选版本的 `patch - 1`，只校验版本次序；真实回滚必须另行确认该 fork 的目标版本确实已发布且可用；`patch === 0` 时无安全默认值，必须显式传入 `--rollback-target`。

步骤：

1. 对有缺陷的版本执行 deprecate（见上），消息指向回滚目标。
2. 将消费端引导到回滚目标版本；在 README/release notes 的兼容矩阵中标记缺陷版本。
3. npm 不支持删除版本，回滚 = deprecate + 引导降级；不要试图 `unpublish` 已传播超过 24h 的版本。

## 紧急补丁（emergency patch）

1. Security owner（安全问题）或 Release owner 从默认分支切出 `hotfix/<描述>` 分支。
2. 最小化修复 + 回归 fixture；不做无关重构。
3. 本地验证：先 `npm run release:drill` 更新当前 tarball 证据，再 `npm run release:pipeline -- --golden-base <approved-commit>`（全门禁）。
4. `npm version patch`、打 tag `vX.Y.Z`、push tag —— 发布由 tag workflow 自动完成（含 provenance attestation）。
5. 对被替代的缺陷版本执行 deprecate，指向补丁版本。

## 证据与审计

- `docs/generated/release/drill-report.json` — Story C 演练报告（drill-only，非真实发布）。
- `docs/generated/release/sbom.json`、`dependencies.json`、`metadata-report.json` — 当前发布工件；已删除的 `compatibility-report.json` 不再是发布门禁或审计输入。
- 正式发布证据：tag workflow 的 pipeline-report 与 npm provenance attestation。
