# RFC-5304 Stories：发布治理

父 RFC：[RFC-5304](../rfc/rfc-5304-release-governance.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`prepublishOnly: build`、LICENSE，尚无 fork attribution/release matrix。目标边界：`scripts/release/` 与 CI，不进入运行时包。

## Story A：完成 attribution、license 与依赖清单

交付：新增 `docs/attribution.md`，记录上游、冻结 commit、MIT 和移植范围；生成 license/dependency/SBOM 检查。

测试：新增 `tests/unit/release-metadata.test.ts`，验证 attribution 字段、tarball license 和生产依赖许可证清单。

验收：缺任一项发布失败。

## Story B：建立可复现 release pipeline

交付：锁定 Node/npm，按顺序运行 type/lint/security/双 DOM/fixture/bundle/pack/smoke，并生成 compatibility report/provenance。

测试：新增 `tests/integration/release-pipeline.test.ts`，用 dry-run 验证步骤、失败短路、未解释 diff 阻止发布。

验收：禁止开发机裸 `npm publish` 作为正式流程。

## Story C：演练发布、回滚与安全修复

交付：对临时 registry/tarball 做发布演练，记录 deprecate/rollback/紧急补丁操作与责任边界。

测试：新增 `tests/integration/release-drill.test.ts`，验证安装、版本 metadata、回滚目标和被篡改 tarball/hash 失败。

验收：演练产物可审计且不触发真实公开发布。

