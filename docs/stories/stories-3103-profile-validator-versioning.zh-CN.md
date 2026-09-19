# RFC-3103 Stories：Profile validator 与版本

父 RFC：[RFC-3103](../rfc/rfc-3103-profile-validator-versioning.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：无统一 runtime validator；安全校验散在 `defuddle.ts`/`standardize.ts`。目标边界：`src/profile/validation/`，纯函数。

## Story A：验证节点与文档基本 schema

交付：实现 kind、必需字段、嵌套和 URL/语言/latex 基础 validator，返回 typed issues。

测试：新增 `tests/unit/profile-validator.test.ts`，每个 kind 正反例、非法属性、危险 URL、错误嵌套。

验收：fail closed，不自动删除字段。

## Story B：验证全局引用不变量

交付：加入重复 Node/Resource/Footnote/Provenance ID、悬空引用和循环限制检查。

测试：新增 `tests/unit/profile-reference-validation.test.ts`，覆盖所有悬空/重复组合和确定错误顺序。

验收：错误使用 JSON Pointer 风格 path。

## Story C：加入 schema version 与 fuzz 门禁

交付：顶层写入 schema version，定义兼容检查与 validator error codes；建立随机深度/节点数 fuzz 测试。

测试：新增 `tests/unit/profile-version.test.ts` 与 `tests/unit/profile-validator-fuzz.test.ts`，覆盖未知 major/minor、深度限制和稳定错误序列化。

验收：validator 无 DOM、网络、rules、exporter 依赖。

