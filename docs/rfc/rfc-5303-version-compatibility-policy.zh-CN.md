# RFC-5303：SemVer、Profile 与 handler ABI 兼容策略

状态：`accepted`  | 父 PRD：[P5.3](../prd/p5-3-npm-productization.zh-CN.md)  | 依赖：RFC-5301、RFC-4201

Story 拆分：[A/B/C 与测试计划](../stories/stories-5303-version-compatibility-policy.zh-CN.md)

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

## 实现与独立验收证据

- `src/public/compatibility/manifest.ts` 定义 package/Profile/handler/rule compiler/rule engine/exporter capability 六个独立维度，提供严格解析、固定字段序列化、未知字段拒绝和深冻结结果。
- `src/public/compatibility/classifier.ts` 使用显式 patch/minor/major 兼容表；未知 future change kind fail-closed 为 major 并要求 release。
- `src/public/compatibility/gate.ts` 已提供 Profile/schema 与 ABI 检查、稳定错误码和 major 迁移说明模板；Profile validator 路径已接入该 gate。
- RFC-5303 manifest/classifier/Profile gate 与 rule-package linker/runtime 聚焦测试、Node/JSDOM 回归、build、typecheck 与边界 lint 均通过；这些证据仍不等于外部 rule-package loader 已完成。
- 发布演练证据已按当前构建重新生成：`npm run release:drill -- --write` 通过，离线 tarball 安装并验证 root/browser/node/compat/full exports。

## 开放问题

- 是否承诺跨 minor 读取旧 Profile 序列化数据：明确延期到后续持久化兼容 RFC；在该 RFC 落地前不承诺跨 minor 的持久化读取。

## 待完成项（2026-09-23）

- 规则 package 的 linker 与 URL runtime index 已统一调用 compatibility gate，并覆盖 handler/compiler/engine ABI；仓库仍没有外部 rule-package loader 或生产编排调用者，Story C 的 loader 接线仍 pending。
- Story C 的 rule-package runtime 接线和生产集成测试完成前，RFC 保持 `accepted`，不得标记为 `implemented`；完成后需重新运行本 RFC 的专属测试和共同回归。
