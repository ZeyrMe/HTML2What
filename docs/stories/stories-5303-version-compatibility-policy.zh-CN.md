# RFC-5303 Stories：版本与兼容策略

父 RFC：[RFC-5303](../rfc/rfc-5303-version-compatibility-policy.zh-CN.md)  | 顺序：A -> B -> C

状态：`superseded`。旧 package/Profile/handler/rule compatibility manifest 与 gate 已删除；当前只保留新契约 validator 的结构、安全和 ABI 约束。

以下 Story 的 `implemented` 标记仅是历史实现证据。`src/public/compatibility/`、旧 compatibility manifest/gate 与对应生产接线已在硬分叉中删除；现役边界只保留当前 Profile validator、handler ABI 和 rule schema 的结构/安全校验，不提供旧版本转换或运行时兼容门禁。

## Story A：定义多维 compatibility manifest（`implemented`）

交付：记录 package、Profile schema、handler ABI、rule compiler/exporter capability 版本及兼容范围。

测试：新增 `tests/unit/compatibility-manifest.test.ts`，覆盖解析、范围、未知 future version 和稳定序列化。

验收：不把所有版本强制等同 package version。

实现说明：`manifest.ts` 提供六维 manifest、严格 parser/constructor、固定字段序列化和深冻结 current manifest；package SemVer、Profile schema range、handler/rule ABI 与 exporter capability 独立建模。

## Story B：实现变更分类器与 SemVer 门禁（`implemented`）

交付：用明确表判定 Profile/API/error/output/handler/rule 变更是 patch/minor/major。

测试：新增 `tests/unit/version-change-classifier.test.ts`，覆盖新增字段、删除 kind、默认输出变化、handler params 变化。

验收：发布脚本不能仅根据 TypeScript API 猜版本。

实现说明：`classifier.ts` 使用显式变更表覆盖 optional field、exporter、Profile 删除/重解释、默认输出、handler params 与 ABI 变化；未知 future kind 统一按 major fail-closed。

## Story C：实现加载前兼容检查与迁移说明（`implemented`）

交付：读取 serialized Profile/rule package 时先判断兼容，拒绝不支持 major；生成 migration guide 模板。

测试：新增 `tests/contract/compatibility-gate.test.ts`，覆盖旧 minor、future major、handler mismatch 和错误 code。

验收：不兼容数据不会进入 validator/runtime 后才随机失败。

实现说明：`gate.ts` 已在 Profile validator 入口拒绝不支持的 Profile major/minor、malformed JSON 与 unknown input kind，并生成 major 升级迁移模板；`linkRulePackage()` 与 `buildUrlRuleIndexFromUnit()` 已在接受编译单元前统一调用 rule-package gate，覆盖 handler/compiler/engine ABI。`src/rules/loader/load-rule-package.ts` 已将 serialized/decoded rule package 接入生产 public、Node、browser 入口，按 decode → compile → gate → link → URL index 固定顺序处理；运行时 hostile input（`null`、数字、数组、缺少字段和恶意 getter）统一 fail-closed，不抛异常。

独立验收：新增 `tests/unit/rule-package-loader.test.ts` 与 `tests/integration/rule-package-loader.test.ts`；RFC-5303 专属测试、Node/JSDOM 全量 `166 files / 1368 tests`、build、typecheck、全部类型/行为/边界 lint、release pipeline dry-run 和离线 release drill 均通过。
