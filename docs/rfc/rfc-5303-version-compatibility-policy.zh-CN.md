# RFC-5303：SemVer、Profile 与 handler ABI 兼容策略

状态：`superseded`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 替代 RFC：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-5301、RFC-4201

Story 拆分：[A/B/C 与测试计划](../stories/stories-5303-version-compatibility-policy.zh-CN.md)

废弃说明：多维 SemVer/Profile/handler backward gate 不属于硬分叉产品；新 Profile/source/rule validators 只负责当前契约的结构和安全校验，不提供旧版本转换或运行时兼容门禁。

> 本 RFC 下方的提案、实现与验收段落均为历史迁移证据；其中列出的 compatibility manifest/gate、旧 loader 接线和 compat/full exports 已删除，不得视为当前代码或当前完成条件。

## 决策摘要

包版本使用 SemVer；Profile schema 和 handler ABI 有独立版本字段及兼容表。公共 API、默认输出和外部规则兼容范围都纳入破坏性变更判断。

## 提案

- 删除/重解释 Profile kind 或字段、改变公共错误 code、移除 export 属于 breaking。
- 新增可忽略字段或新 exporter 通常为 minor，但必须提供 fallback。
- handler version 变化由 rule compiler 检查；不兼容规则包在加载前拒绝。
- legacy Markdown 默认变化按 RFC-5103 例外流程审查。
- 每个 release 发布兼容矩阵：package、profile schema、handler ABI、rule compiler。

## 备选方案

- 只看 TypeScript API 决定 SemVer：拒绝，输出行为与规则 ABI 同样是产品契约。
- 所有内部 schema 都跟包版本相同：拒绝，无法精确表达兼容。

## 验收

- 典型变更案例有版本决策测试表。
- 规则包和序列化 Profile 可在加载前判断兼容。
- migration guide 模板覆盖 major 升级。

## 历史实现与独立验收证据（仅供审计，以下路径为已删除的历史实现）

- 历史 `src/public/compatibility/manifest.ts` 曾定义 package/Profile/handler/rule compiler/rule engine/exporter capability 六个独立维度，提供严格解析、固定字段序列化、未知字段拒绝和深冻结结果。
- 历史 `src/public/compatibility/classifier.ts` 曾使用显式 patch/minor/major 兼容表；未知 future change kind fail-closed 为 major 并要求 release。
- 历史 `src/public/compatibility/gate.ts` 曾提供 Profile/schema 与 ABI 检查、稳定错误码和 major 迁移说明模板；Profile validator 路径当时已接入该 gate。
- RFC-5303 manifest/classifier/Profile gate、rule-package linker/runtime 与外部 loader 聚焦测试、Node/JSDOM 回归、build、typecheck 与边界 lint 当时均通过；`loadRulePackage()` 曾接入 `defuddle/node`、`defuddle/browser` 与历史 `src/public` 生产入口。
- 现役实现仅保留当前仓库中的 Profile/rule/handler validator（位于 `src/api` 合同层），不依赖上述已删除的 `src/public/compatibility/*` 路径。
- 当时的发布演练曾验证 root/browser/node/compat/full exports；compat/full 入口随后已由 RFC-6101 删除，本条不构成现役发布证据。

## 开放问题

- 是否承诺跨 minor 读取旧 Profile 序列化数据：明确延期到后续持久化兼容 RFC；在该 RFC 落地前不承诺跨 minor 的持久化读取。

## 收口记录（2026-09-23）

- `src/rules/loader/load-rule-package.ts` 提供唯一外部加载边界：严格解码输入后依次执行 compile、compatibility gate、link 和 URL index；malformed package、ABI mismatch、unknown handler、selector 错误和依赖循环均 fail-closed。
- `loadRulePackage()` 已从 Node、browser 和 public 入口导出；`tests/unit/rule-package-loader.test.ts` 与 `tests/integration/rule-package-loader.test.ts` 覆盖成功路径、hostile input、稳定错误码、ABI mismatch、未知 handler、依赖循环和 URL 查询。
- Story C 的生产接线是历史快照；RFC 当前为 `superseded`，P5.3 的现役状态和后续验收以规划审计及 RFC-6201 新 contract 为准。
