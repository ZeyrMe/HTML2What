# RFC-4301 Stories：规则 schema 与规则包

父 RFC：[RFC-4301](../rfc/rfc-4301-rule-schema-packaging.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`constants.ts` selector 列表、`extractor-registry.ts` URL 匹配。目标边界：`src/rules/schema/`，纯数据且 DOM-free。

当前进度（RFC 本体仍为 `proposed`，代码与测试已落地）：

- Story A：已实现（`src/rules/schema/contracts.ts` + `tests/unit/rule-schema.test.ts`）。
- Story B：已实现（`src/rules/schema/package-contracts.ts`、`package-validate.ts` + `tests/unit/rule-package-manifest.test.ts`）。
- Story C：已实现（`src/rules/schema/parse.ts`、`canonical.ts`、`hash.ts` + `tests/unit/rule-parser.test.ts`）。
- 规则包尚未接入生产编排（`src/rules/` 目前仅被自身测试与 `src/compatibility/gate.ts` 的 rule-package ABI 校验消费），故 RFC-4301 状态保持 `proposed`，与[收尾审计](../architecture-closeout-2026-09-23.zh-CN.md)一致。

## Story A：定义 RuleDefinition schema

交付：定义 stable ID、URL/DOM match、selectors、handler reference/params、priority/excludes；未知字段拒绝。

测试：新增 `tests/unit/rule-schema.test.ts`，覆盖最小/完整规则、非法 selector shape、函数值与未知字段。

验收：schema 不包含 level 或可执行表达式。

## Story B：定义 RulePackage manifest

交付：定义 package ID/version/engine range/files/hash，官方/外部包共享数据格式。

测试：新增 `tests/unit/rule-package-manifest.test.ts`，覆盖路径穿越、重复文件、版本范围和稳定序列化。

验收：manifest 不提供动态 import/handler URL。

## Story C：实现 parser 与 canonical serializer

交付：unknown 输入经 parser 成为 typed rule/package，再按稳定字段顺序序列化。

测试：新增 `tests/unit/rule-parser.test.ts`，覆盖 hostile JSON、round-trip、相同语义同 hash 输入。

验收：所有外部数据从 `unknown` 开始，无 `any`。

