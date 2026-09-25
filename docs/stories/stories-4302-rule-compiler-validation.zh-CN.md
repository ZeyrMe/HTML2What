# RFC-4302 Stories：规则编译与校验

父 RFC：[RFC-4302](../rfc/rfc-4302-rule-compiler-validation.zh-CN.md)  | 顺序：A -> B -> C

历史锚点：运行时直接使用 selector/mapping。目标边界记录：`src/rules/compiler/`，DOM-free 构建工具。

当前命运：`deferred`（父 RFC 当前未按 RFC-6201 新边界重新验收）。以下 Story 仅保留局部代码与测试的历史证据，不构成当前 RFC 完成证明：

- Story A：已实现（`src/rules/compiler/compile.ts`、`semver.ts` + `tests/unit/rule-compiler-canonical.test.ts`）。
- Story B：已实现（`src/rules/compiler/link.ts`、`selector-parser.ts` + `tests/unit/rule-compiler-linking.test.ts`）；旧 compatibility gate 不再是现役生产边界，不能作为当前验收证据。
- Story C：已实现（`src/rules/compiler/conflicts.ts` + `tests/unit/rule-conflicts.test.ts`）。
- 编译器尚未按 RFC-6201 的新 Source/Profile contract 接入生产编排；`src/rules/compiler/` 目前仅被自身测试消费。父 RFC 仍为 `deferred`，等待 RFC-6201 完成后重新定义生产接线与验收边界。

## Story A：实现 canonical compile unit 与 hash

交付：把 parsed package 规范化为排序稳定的 compile unit，记录 compiler/engine ABI 与内容 hash。

测试：新增 `tests/unit/rule-compiler-canonical.test.ts`，覆盖顺序无关、语义变化 hash、重复 ID。

验收：相同输入字节稳定。

## Story B：链接 selector、handler 与 params

交付：用 selector parser 验证语法，对 handler manifest 静态链接并验证版本/params。

测试：新增 `tests/unit/rule-compiler-linking.test.ts`，覆盖非法 selector、悬空 handler、版本和 params 错误。

验收：compiler 不实例化 DOM 或 handler。

## Story C：实现冲突与 override 图

交付：检测重复、不可达、排除循环和冲突；intentional override 必须显式指向目标。

测试：新增 `tests/unit/rule-conflicts.test.ts`，覆盖 fatal/warning/override、循环和稳定诊断顺序。

验收：不使用“最后一条获胜”隐式规则。
