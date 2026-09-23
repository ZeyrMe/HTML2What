# RFC-5303 Stories：版本与兼容策略

父 RFC：[RFC-5303](../rfc/rfc-5303-version-compatibility-policy.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/public/compatibility/` 已冻结 package、Profile、handler、rule ABI 与 exporter capability 的纯版本契约；不进入 DOM 或 runtime 编排。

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

## Story C：实现加载前兼容检查与迁移说明（`in-progress`）

交付：读取 serialized Profile/rule package 时先判断兼容，拒绝不支持 major；生成 migration guide 模板。

测试：新增 `tests/contract/compatibility-gate.test.ts`，覆盖旧 minor、future major、handler mismatch 和错误 code。

验收：不兼容数据不会进入 validator/runtime 后才随机失败。

实现说明：`gate.ts` 已在 Profile validator 入口拒绝不支持的 Profile major/minor、malformed JSON 与 unknown input kind，并生成 major 升级迁移模板；`linkRulePackage()` 与 `buildUrlRuleIndexFromUnit()` 已在接受编译单元前统一调用 rule-package gate，覆盖 handler/compiler/engine ABI。仓库仍没有外部 rule-package loader 或生产编排调用者，故 Story C 的 loader 接线保持进行中。运行时 hostile input（`null`、数字、数组和缺少 kind 的对象）统一返回 `input-kind-unsupported`，不抛异常。

独立验收（已完成部分）：RFC-5303 manifest/classifier/Profile gate 与 linker/runtime 聚焦测试、Node/JSDOM 全量 `161 files / 1333 tests`、build、typecheck、全部类型/行为/边界 lint 及离线 release drill 均通过。外部 rule-package loader 的生产集成测试待 Story C 收口后补齐。
