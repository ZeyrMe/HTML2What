# RFC-5303 Stories：版本与兼容策略

父 RFC：[RFC-5303](../rfc/rfc-5303-version-compatibility-policy.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：只有 package version，无 Profile/handler/rule ABI 兼容表。目标边界：`src/public/compatibility/` 纯版本逻辑。

## Story A：定义多维 compatibility manifest

交付：记录 package、Profile schema、handler ABI、rule compiler/exporter capability 版本及兼容范围。

测试：新增 `tests/unit/compatibility-manifest.test.ts`，覆盖解析、范围、未知 future version 和稳定序列化。

验收：不把所有版本强制等同 package version。

## Story B：实现变更分类器与 SemVer 门禁

交付：用明确表判定 Profile/API/error/output/handler/rule 变更是 patch/minor/major。

测试：新增 `tests/unit/version-change-classifier.test.ts`，覆盖新增字段、删除 kind、默认输出变化、handler params 变化。

验收：发布脚本不能仅根据 TypeScript API 猜版本。

## Story C：实现加载前兼容检查与迁移说明

交付：读取 serialized Profile/rule package 时先判断兼容，拒绝不支持 major；生成 migration guide 模板。

测试：新增 `tests/contract/compatibility-gate.test.ts`，覆盖旧 minor、future major、handler mismatch 和错误 code。

验收：不兼容数据不会进入 validator/runtime 后才随机失败。

