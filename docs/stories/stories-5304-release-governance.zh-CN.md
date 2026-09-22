# RFC-5304 Stories：发布治理

父 RFC：[RFC-5304](../rfc/rfc-5304-release-governance.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`scripts/release/` 与 tag workflow 已形成 fail-closed 发布治理闭环；治理脚本和报告不进入运行时包。

## Story A：完成 attribution、license 与依赖清单（`implemented`）

交付：新增 `docs/attribution.md`，记录上游、冻结 commit、MIT 和移植范围；生成 license/dependency/SBOM 检查。

测试：新增 `tests/unit/release-metadata.test.ts`，验证 attribution 字段、tarball license 和生产依赖许可证清单。

验收：缺任一项发布失败。

实现说明：`docs/attribution.md` 提供上游仓库、冻结 commit、MIT、fork 范围等机器可读字段；metadata gate 生成依赖许可证清单与 SPDX-2.3 SBOM，pack gate 校验 tarball allowlist 并拒绝内部目录。

## Story B：建立可复现 release pipeline（`implemented`）

交付：锁定 Node/npm，按顺序运行 type/lint/security/双 DOM/fixture/bundle/pack/smoke，并生成 compatibility report/provenance。

测试：新增 `tests/integration/release-pipeline.test.ts`，用 dry-run 验证步骤、失败短路、未解释 diff 阻止发布。

验收：禁止开发机裸 `npm publish` 作为正式流程。

实现说明：`pipeline.mjs` 固定 13 步并在失败后短路；`.nvmrc` 锁定 Node major，golden explanation gate 阻止未解释变更，clean-install smoke 和 compatibility report 产出可审计证据。workflow 仅在 tag push 中发布。

## Story C：演练发布、回滚与安全修复（`implemented`）

交付：对临时 registry/tarball 做发布演练，记录 deprecate/rollback/紧急补丁操作与责任边界。

测试：新增 `tests/integration/release-drill.test.ts`，验证安装、版本 metadata、回滚目标和被篡改 tarball/hash 失败。

验收：演练产物可审计且不触发真实公开发布。

实现说明：`release-drill.mjs` 在离线 tarball 安装前复核 sha512，篡改注入 fail-closed；rollback target 要求严格低于候选版本，runbook 明确 deprecate、回滚和 emergency patch 的 release/package/security owner 责任边界，演练不会执行真实发布。

独立验收：Story A/B/C 专属测试 `3 files / 13 tests`，Node/JSDOM 全量 `158 files / 1315 tests`，build、typecheck、类型/行为/边界 lint、pack、clean-install smoke、pipeline dry-run 与 release drill 均通过。
