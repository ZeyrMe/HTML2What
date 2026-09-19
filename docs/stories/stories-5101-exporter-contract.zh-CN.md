# RFC-5101 Stories：Exporter contract

父 RFC：[RFC-5101](../rfc/rfc-5101-exporter-contract.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`markdown.ts` 返回字符串，`DefuddleResponse` 混合内容/metadata。目标边界：`src/exporters/contracts.ts`，DOM-free。

## Story A：定义配置与结果 union

交付：定义 format、通用/方言 options、output/mediaType、success/lossy/failure result 和 diagnostics。

测试：新增 `tests/unit/exporter-contract.test.ts`，覆盖判别联合、默认配置、非法 format 和 exhaustive consumer。

验收：输入只能是 validated Profile brand。

## Story B：实现 exporter 输入/配置 validator

交付：公共边界先验证 Profile version 与 option schema，再调用 renderer；invalid 不被 renderer 修复。

测试：新增 `tests/unit/exporter-validation.test.ts`，覆盖 invalid Profile、unknown option、unsupported schema version。

验收：validator 无 DOM/source/rules 依赖。

## Story C：建立内置 exporter registry

交付：静态注册 format -> exporter/capabilities，禁止运行时远程实现；提供 deterministic lookup。

测试：新增 `tests/unit/exporter-registry.test.ts`，覆盖重复 format、未知 format、冻结 registry 和稳定枚举。

验收：registry 只依赖 exporter port/Profile。

