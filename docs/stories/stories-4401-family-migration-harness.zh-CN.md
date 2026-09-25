# RFC-4401 Stories：规则家族迁移 harness

父 RFC：[RFC-4401](../rfc/rfc-4401-family-migration-harness.zh-CN.md)  | 顺序：A -> B -> C

状态：`superseded`。RFC-6101 Story D 已删除本 pack 的 manifest、dual-run diff、switch gate 与 rollback material；以下内容仅保留历史实施证据。

当前锚点：`tests/fixtures.test.ts` 主要比较最终 Markdown。目标边界：`tests/harness/` 只服务迁移，不进入 runtime bundle。

当前命运：`superseded`。以下 Story 仅保留迁移期 harness 的历史实施证据；旧双跑、切换、回滚门禁不再是产品验收，也不构成 RFC-6201 的完成证明：

- Story A：已提交（`tests/harness/family-fixture-manifest.ts` + `scripts/check-family-fixture-manifest.mjs`）。
- Story B：已实现（`tests/harness/family-migration-diff.ts` + `scripts/check-family-migration-diff.mjs`）。纯函数 old/new 双跑 diff：输入为闭集 envelope（normalized DOM 摘要、Profile 纯数据、diagnostics 纯数据、Markdown），差异分类固定为 structural/semantic/diagnostic/serialization，未知字段 fail-closed；报告只含稳定 hash/长度/计数与 manifest 复核 reason，无绝对路径、时间戳、原文内容；差异按 Story A manifest 的 allowedDifferences 区分 explained/unexplained，任何未解释差异使 `ok=false`；同一输入序列化 byte-identical、固定排序；`serializeMigrationReports` 供 CI 存 artifact，`--write-artifact` 显式写入且禁止写入 `tests/expected/`。自测：`node scripts/check-family-migration-diff.mjs self-test`（含 fail-closed、determinism、tamper 拒绝），artifact 校验：`check <artifact.json>`。专属 vitest（`tests/unit/migration-diff.test.ts`）已补齐并通过。
- Story C：已实现（`tests/harness/family-switch.ts` + `scripts/check-family-switch.mjs`）。迁移期、仅限 `tests/harness` 的纯数据 family switch API：闭集模式 `legacy`/`shadow`/`new`，`shadow` 只跑新路径但结构上不可能影响结果（`selectedPath` 恒为 legacy），只有 `new` 才选择新路径；切到 `new` 要求该家族在 Story A manifest 全覆盖、每个 fixture 都有 Story B 报告、所有报告 `ok=true` 且零 unexplained diff，任何缺失报告、报告不 ok、unexplained diff、错误 family/fixture、未知模式/字段均 fail-closed；`rollbackFamilyToLegacy` 提供免门禁、不变更原状态的即时回滚；`checkLegacyDeletion` 删除门禁要求家族已通过切换门禁且迁移 flag 导出名不得出现在注入的公开 API 面（闭集 issue code `flag-exposed-as-public-api`），flag 永不成为长期用户 API。决策/issue 只含 fixture 路径、计数与类型化 code，不泄露原文或绝对路径；无 DOM/runtime 依赖。自测：`node scripts/check-family-switch.mjs self-test`（覆盖 shadow 隔离、new 选择、blocked switch、回滚、删除门禁、flag API 面检查与隐私断言）；审批 artifact 校验：`check <approval.json>`（含 `{family, reports, flagExportNames?}`）。专属 vitest（`tests/integration/family-switch.test.ts`）已补齐并通过。

## Story A：建立家族 fixture manifest

交付：为 fixture 标注 family、关键 behavior、Profile 断言和允许差异；先录入 math/code/media/footnote/callout。

测试：新增 `tests/unit/family-fixture-manifest.test.ts`，检查每个列入 fixture 存在、行为有效、无重复归属冲突。

验收：manifest 不自动改写 expected。

## Story B：实现 old/new 双跑 diff

交付：同输入运行 legacy/new path，比较 normalized DOM、Profile、diagnostics 和 Markdown，分类差异。

测试：新增 `tests/unit/migration-diff.test.ts`，覆盖结构/语义/诊断/序列化差异和 deterministic report。

验收：报告截断敏感正文，CI 可存 artifact。

## Story C：实现家族切换与删除门禁

交付：迁移期 feature flag 选择结果；只有零未解释 diff 才允许切默认并删除 legacy。已实现于 `tests/harness/family-switch.ts`（`resolveFamilySwitch` / `rollbackFamilyToLegacy` / `checkLegacyDeletion`）与 `scripts/check-family-switch.mjs`。

测试：新增 `tests/integration/family-switch.test.ts`，覆盖 shadow 隔离、legacy/new 切换门禁、回滚、篡改报告与未知字段的 fail-closed 拒绝，以及 flag 不得暴露为公开 API 的检查。

验收：flag 不公开为长期用户 API。
