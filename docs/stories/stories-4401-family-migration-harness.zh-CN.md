# RFC-4401 Stories：规则家族迁移 harness

父 RFC：[RFC-4401](../rfc/rfc-4401-family-migration-harness.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`tests/fixtures.test.ts` 主要比较最终 Markdown。目标边界：`tests/harness/` 只服务迁移，不进入 runtime bundle。

当前进度（RFC 本体仍为 `proposed`）：

- Story A：已提交（`tests/harness/family-fixture-manifest.ts` + `scripts/check-family-fixture-manifest.mjs`）。
- Story B：已实现（`tests/harness/family-migration-diff.ts` + `scripts/check-family-migration-diff.mjs`）。纯函数 old/new 双跑 diff：输入为闭集 envelope（normalized DOM 摘要、Profile 纯数据、diagnostics 纯数据、Markdown），差异分类固定为 structural/semantic/diagnostic/serialization，未知字段 fail-closed；报告只含稳定 hash/长度/计数与 manifest 复核 reason，无绝对路径、时间戳、原文内容；差异按 Story A manifest 的 allowedDifferences 区分 explained/unexplained，任何未解释差异使 `ok=false`；同一输入序列化 byte-identical、固定排序；`serializeMigrationReports` 供 CI 存 artifact，`--write-artifact` 显式写入且禁止写入 `tests/expected/`。自测：`node scripts/check-family-migration-diff.mjs self-test`（含 fail-closed、determinism、tamper 拒绝），artifact 校验：`check <artifact.json>`。专属 vitest（`tests/unit/migration-diff.test.ts`）已补齐并通过。

## Story A：建立家族 fixture manifest

交付：为 fixture 标注 family、关键 behavior、Profile 断言和允许差异；先录入 math/code/media/footnote/callout。

测试：新增 `tests/unit/family-fixture-manifest.test.ts`，检查每个列入 fixture 存在、行为有效、无重复归属冲突。

验收：manifest 不自动改写 expected。

## Story B：实现 old/new 双跑 diff

交付：同输入运行 legacy/new path，比较 normalized DOM、Profile、diagnostics 和 Markdown，分类差异。

测试：新增 `tests/unit/migration-diff.test.ts`，覆盖结构/语义/诊断/序列化差异和 deterministic report。

验收：报告截断敏感正文，CI 可存 artifact。

## Story C：实现家族切换与删除门禁

交付：迁移期 feature flag 选择结果；只有零未解释 diff 才允许切默认并删除 legacy。

测试：新增 `tests/integration/family-switch.test.ts`，覆盖 shadow、legacy/new 切换、回滚和 flag 删除检查。

验收：flag 不公开为长期用户 API。

