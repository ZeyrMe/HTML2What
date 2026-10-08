# HTML2What PRD 索引

> 状态：规划索引；具体命运以契约收口审计为准。P6.1/RFC-6101/RFC-6201 主线已于 2026-09-27 完成收口（`implemented`）；后续仅处理独立 residual/out-of-scope（如 RFC-4201 resource channel ABI、LWN 日期时区）。P2-P5 历史条目仍按 `merge`、`deferred` 或 `superseded` 阅读，不因主线完成而复活。
>
> 目标：把 `Defuddle` 分叉逐步收敛为一个可独立发布的网页规范文档提取引擎。浏览器扩展属于后续独立项目，不在本组 PRD 的实现范围内。

每个 PRD 的技术决策已经进一步拆分，统一入口见 [RFC 索引](../rfc/README.zh-CN.md)。
RFC 的最小执行单元与测试计划见 [Story 索引](../stories/README.zh-CN.md)。
当前代码、输入输出边界与交付状态的收尾快照见 [硬分叉边界、输入输出与文档收口审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)。

历史硬分叉审计见 [2026-09-23 历史快照](../planning-audit-2026-09-23-hard-fork.zh-CN.md)；当前状态以 [2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md) 为准，其中“规划命运归档”小节给出每个 PRD/RFC/Story pack 的唯一命运分类（keep / merge / deferred / superseded）：keep 线（P6.1、RFC-6101、RFC-6201 及其 Story pack，RFC-5304 治理基础）已于 2026-09-27 完成收口，后续仅处理独立 residual/out-of-scope；merge 线已并入 RFC-6201 并随其收口，不再作为独立执行线。`superseded` 表示历史目标被新产品边界替代，不表示历史证据丢失。

所有 PRD 和 RFC 共同受 [工程硬约束](../engineering-constraints.zh-CN.md) 约束，包括禁用 `any`、严格索引检查、禁止 JavaScript 黑魔法和 DOM 实现无关性。

## 如何阅读

本目录只覆盖正式工程阶段。阶段 A（冻结和加固基线）是 P0 打扫卫生，不计入 PRD；它完成之前不应开始改变管线行为。每个 PRD 都有明确的前置依赖、非目标、交付物和验收标准。PRD 的状态使用：`planned`、`in-progress`、`accepted`、`deferred`、`superseded`。

实现顺序不是按文件顺序自由选择，而是沿依赖链推进：

```text
P0 基线加固
  -> P2 管线边界
  -> P3 Document Profile
  -> P4 来源、规则与 handler
  -> P5 exporter 与 NPM 产品化
```

## PRD 总表

| 编号 | 名称 | 依赖 | 主要交付物 |
| --- | --- | --- | --- |
| P2.1 | [处理上下文与不可变输入副本](p2-1-context-clone.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P0 | `ProcessingContext`、clone/source adapter 边界 |
| P2.2 | [显式五阶段编排](p2-2-pipeline-orchestration.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P2.1 | `find -> recover -> filter -> normalize -> export` 管线 |
| P2.3 | [exporter 边界](p2-3-export-boundary.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P2.2 | 仅依赖新 Profile/IR 的 exporter 边界；旧 Markdown 兼容目标已废弃 |
| P2.4 | [新引擎接管与 legacy 编排器退役](p2-4-engine-takeover-legacy-retirement.zh-CN.md)（`superseded`，由 P6.1 替代） | P2.1 至 P2.3、P3.1、P3.3、P4.1、P4.2 | 生产路径切换到唯一 orchestrator、legacy facade 与门禁退役 |
| P3.1 | [Profile schema 与 validator](p3-1-profile-schema.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P2.2 | 闭集类型、validator、错误模型 |
| P3.2 | [规范化行为表与 fallback](p3-2-canonicalization.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P3.1 | 可审查行为矩阵、canonicalizer |
| P3.3 | [诊断、来源与恢复状态](p3-3-diagnostics-provenance.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P3.1 | provenance、diagnostics、`exact/reconstructed/failed` |
| P4.1 | [统一 source document 契约](p4-1-source-contract.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P2.2、P3.1 | DOM/API/extractor 统一输入 |
| P4.2 | [handler registry 与生命周期](p4-2-handler-registry.zh-CN.md)（`deferred`，merge 入 RFC-6201） | P3.1、P3.3 | handler ABI、注册表、阶段调度 |
| P4.3 | [规则 schema、编译器与运行时索引](p4-3-rule-compiler.zh-CN.md)（`deferred`，等待新 handler/source contract） | P4.2 | 声明式规则、绑定校验、冲突检查 |
| P4.4 | [官方规则与 handler 家族迁移](p4-4-rule-handler-migration.zh-CN.md)（`deferred`，旧 migration harness 已废弃） | P4.1、P4.3 | 数学、代码、图片、脚注、callout、平台迁移 |
| P5.1 | [兼容 Markdown exporter](p5-1-compatible-markdown.zh-CN.md)（`superseded`，由 P6.1 替代；仅 RFC-5101 exporter contract 作为新基础延续） | P3.1、P4.4 | 与当前输出兼容的独立 exporter |
| P5.2 | [exporter 能力矩阵与更多格式](p5-2-exporter-matrix.zh-CN.md)（`deferred`，由 RFC-6201 exporter contract 重验收） | RFC-6201 | CommonMark/GFM/Obsidian/HTML/Plain Text |
| P5.3 | [NPM 引擎产品化](p5-3-npm-productization.zh-CN.md)（`deferred`，等待 RFC-6201 完成） | RFC-6201、RFC-5304 | `read`/`export` 公共 API、构建、类型、发布 |

## P6：独立硬分叉

| PRD | 目标 | 依赖 |
| --- | --- | --- |
| P6.1 | `implemented`：[独立新引擎硬分叉与兼容债务清理](p6-1-hard-fork-new-engine.zh-CN.md)（2026-09-27 最终收口） | 四大 contract/runtime/retirement/rebaseline 均已满足；独立 residual 另行跟踪 |

## P7：Canonical 入口减法

| P7.1 | `implemented`：[Canonical 公共入口收口](p7-1-canonical-entrypoint-consolidation.zh-CN.md) | 删除 hard-fork/public 重复边界，保留唯一最终入口 |

## P8：Application/runtime shell 减法

| P8.1 | `implemented`：[Application runtime shell 退役](p8-1-application-runtime-shell-retirement.zh-CN.md) | `ExtractionSession` 已删除，runtime record + preparation/host 函数成为唯一宿主 |
| P8.2 | `implemented`：[Orchestrator policy shell 退役](p8-2-orchestrator-policy-shell-retirement.zh-CN.md) | 删除未被生产使用的 policy wrapper，保留固定五阶段 runner 与 application policy |
| P8.3 | `implemented`：[Canonical stage injection 收缩](p8-3-canonical-stage-injection-shrink.zh-CN.md) | 删除无生产调用者的五个 stage factory 注入，仅保留窄 runner seam |

## P0 前置门禁（不计 PRD）

- ✅ 固定 fork 来源、冻结提交、许可证和 `upstream` remote（`https://github.com/kepano/defuddle.git`）。
- ✅ 禁止 fixture 缺失时自动生成 expected；更新必须使用 `npm run test:update-fixtures`。
- ✅ 已为代表性 normal-DOM fixture 冻结过渡 HTML/Profile golden；最终闭集 Profile golden 仍随 P3 schema/validator 补齐。
- ✅ 覆盖 `srcSet`、`noscript`、`removeImages` 的 live DOM 不变测试已落地：`tests/no-mutate-live-doc.test.ts` 中 "does not mutate srcSet, lazy attributes, noscript, or images across repeated parses" 用例以 `removeImages: true` 连续解析两次，断言 `srcset`、`data-src`、`noscript` 数量与整棵文档 HTML（属性排序归一化后）不变。该测试通过 `tests/helpers.ts` 的 `parseDocument` 默认在 linkedom 下运行，`DOM=jsdom` 时切到 JSDOM，同一用例覆盖两种 DOM 后端。
- ✅ 代理测试改为纯本地代理选择逻辑，不发起网络请求。
- ✅ 清理显式 `any` 和未检查索引，开启对应 TypeScript/lint 门禁。
- ✅ 建立 DOM 实现无关与 DOM-free 模块的 import boundary 门禁。

当前 P0 工程门禁退出条件已满足：Defuddle 行为可稳定重放，fixture 不会静默接受新输出，类型和边界检查可重复执行。中间 Profile golden 仍是尚未存在的后续架构能力，不能冒充已完成；live DOM 不变测试目前覆盖的是上述具体场景，并非完整的 P2 输入所有权契约。

## 共同交付规则

每个 PRD 的实现都必须：

1. 保持引擎不导入 `chrome.*`，不引入扩展 UI、storage、权限和订阅实现。
2. 给新增公共类型和边界添加单元测试、fixture 测试或契约测试。
3. 说明对现有 209 个页面 fixture 的影响；行为不变的 PRD 必须达到零 golden diff。
4. 记录失败、降级和未知结构，不能以空字符串或静默删除代替诊断。
5. 通过 TypeScript 构建、lint、linkedom/JSDOM 测试和 bundle size 门禁。
6. 保持 `strict: true`，显式启用 `noImplicitAny`、`noUncheckedIndexedAccess`，生产代码、测试和公共类型中不允许 `any`。
7. 不使用动态执行、prototype 修改、隐式全局状态、双重断言等 JavaScript/TypeScript 黑魔法。
8. DOM-facing 代码通过 port/adapter 工作；Profile、validator、规则编译器、exporter 和公共结果保持 DOM-free。

## 阶段完成定义

阶段完成不是“代码已提交”，而是满足对应 PRD 的验收标准，并更新架构文档、测试矩阵和未决事项。若某项需要改变已有 Markdown 输出，必须先提交行为表和迁移说明，再更新 golden；不能把 golden 变化当作实现细节掩盖。

## 独立项目边界

这组 PRD 产出的是一个模块化单体引擎：`core`、`handlers`、`rules`、`exporters` 在同一 NPM 包内协作。未来扩展项目通过 NPM 使用它；扩展的 picker、popup、storage、权限和规则订阅另立项目、另立 PRD。
