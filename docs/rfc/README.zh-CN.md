# HTML2What RFC 索引

> 状态：RFC 按各自文档标注；`implemented` 表示对应 Story A/B/C、专属测试、共同回归和文档证据均已完成。
>
> 上游范围由 [PRD 索引](../prd/README.zh-CN.md)定义。本目录把每个 PRD 拆成可以独立评审、实现、测试和回滚的技术决策。当前阶段状态以[2026-09-26 边界与契约审计](../planning-audit-2026-09-26-boundary-closeout.zh-CN.md)为准，其中“规划命运归档”小节给出每个 RFC/PRD/Story pack 的唯一命运分类（keep / merge / deferred / superseded）：merge 线的有效契约内容并入 RFC-6201 的四大 contract 与迁移 backlog，不再作为独立执行线。2026-09-23/24 的审计文件仅保留为历史快照。

所有 RFC 都必须遵守 [工程硬约束](../engineering-constraints.zh-CN.md)；RFC 不能以局部设计为由重新引入 `any`、JavaScript 黑魔法或具体 DOM 实现依赖。

历史 RFC 已拆为各自的 Story pack；当前收口 RFC-6201 额外拆为 A-D。模块落点与测试用例见 [Story 索引](../stories/README.zh-CN.md)。

## RFC 的职责

PRD 回答“要交付什么以及何时算完成”；RFC 回答“具体采用什么技术契约、为什么、如何迁移”。一份 RFC 只拥有一个主要决策面。跨 RFC 的公共约束仍以架构文档和父 PRD 为准，不在子文档中重复发明。

状态流转：

```text
proposed -> accepted -> in-progress -> implemented -> superseded
              \-> deferred
              \-> rejected
```

- `proposed`：可讨论，不授权把草案描述成现状。
- `accepted`：核心决策和验收方式已确认，可以实施。
- `in-progress`：已有实现或专属测试证据，但依赖、父级验收或 RFC-6101 重基线尚未完成。
- `implemented`：代码、测试、迁移和文档全部完成。
- `deferred`：明确暂不执行，原因和后续触发条件记录在规划审计中。
- `superseded/rejected`：必须链接替代 RFC 或记录拒绝原因。

## 拆分原则

1. 类型契约、运行时策略、迁移过程分别评审。
2. 行为保持型重构与行为改变型迁移不得放在同一 RFC。
3. 核心只定义 ports；DOM、API、规则包和输出格式作为 adapters。
4. 每份 RFC 必须有可自动验证的验收方法和明确回滚边界。
5. 仍不包含浏览器扩展、picker、popup、storage、权限和订阅实现。
6. `strict`、禁止 `any`、`noUncheckedIndexedAccess` 和 DOM-free 模块边界属于验收前提，不在每份 RFC 中重复协商。

## P2：管线边界（9 RFC）

### P2.1 处理上下文与不可变输入副本

分析：该 PRD 同时包含入口类型、DOM 所有权和入口准备三类风险。若一起实施，live DOM 修改回归很难定位，因此拆为三个顺序 RFC。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-2101](rfc-2101-read-input-context.zh-CN.md)（`deferred`） | `ReadInput`、`ProcessingContext` 与所有权 | P0 |
| [RFC-2102](rfc-2102-immutable-dom-clone.zh-CN.md)（`deferred`） | DOM clone 和不可变输入保证 | RFC-2101 |
| [RFC-2103](rfc-2103-document-preparation.zh-CN.md)（`deferred`） | shadow DOM、streaming SSR 与入口准备 | RFC-2102 |

### P2.2 显式五阶段编排

分析：阶段的数据契约、控制流和可观测性变化速度不同。先固定接口，再替换控制流，最后统一错误与计时，可以维持零 golden diff。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-2201](rfc-2201-stage-contracts.zh-CN.md)（`deferred`） | 五阶段输入输出契约 | RFC-2103 |
| [RFC-2202](rfc-2202-orchestrator-state-machine.zh-CN.md)（`deferred`） | orchestrator、重试和回退状态机 | RFC-2201 |
| [RFC-2203](rfc-2203-stage-observability.zh-CN.md)（`deferred`） | 阶段错误、计时和 debug 事件 | RFC-2202 |

### P2.3 exporter 兼容边界

分析：先建立只能依赖 normalized input 的出口 port，再搬迁历史 Markdown。二者分开可用依赖测试阻止网页逻辑反向渗入 exporter。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-2301](rfc-2301-exporter-port.zh-CN.md)（`deferred`） | exporter port 与依赖方向 | RFC-2201 |
| [RFC-2302](rfc-2302-legacy-markdown-extraction.zh-CN.md)（`deferred`） | 历史 Markdown 的零差异迁移 | RFC-2301、RFC-2203 |

### P2.4 新引擎接管与 legacy 编排器退役

分析：接管不是第四个新能力，而是运行时所有权的转移。先用契约与事实矩阵固化 legacy retry 语义，再翻转生产入口，最后退役旧编排器与迁移期门禁；三步必须顺序执行且可独立回滚。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-2401](rfc-2401-engine-takeover-and-legacy-retirement.zh-CN.md)（`superseded`） | 运行时所有权转移到 application use case + 唯一 orchestrator | RFC-2202、RFC-2203、RFC-2301 |

## P3：Document Profile（9 RFC）

### P3.1 Profile schema 与 validator

分析：内容节点代数、文档级引用和 runtime 验证是三个不同的兼容边界。节点 schema 先稳定，资源与引用再绑定，最后确定 validator 错误和版本策略。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-3101](rfc-3101-profile-node-algebra.zh-CN.md)（`deferred`） | Profile node 闭集与嵌套约束 | RFC-2201 |
| [RFC-3102](rfc-3102-document-resources-references.zh-CN.md)（`deferred`） | metadata、resources 和跨节点引用 | RFC-3101 |
| [RFC-3103](rfc-3103-profile-validator-versioning.zh-CN.md)（`deferred`） | validator、错误路径和 schema 版本 | RFC-3102 |

### P3.2 规范化行为表与 defined fallback

分析：行为登记、DOM 到 Profile 的转换和未知结构降级应分开。这样新增语义需要先登记，不会借 fallback 绕过 schema。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-3201](rfc-3201-profile-behavior-registry.zh-CN.md)（`deferred`） | 行为表及变更治理 | RFC-3101 |
| [RFC-3202](rfc-3202-canonicalizer.zh-CN.md)（`deferred`） | canonicalizer 规则与属性迁移 | RFC-3201、RFC-3103 |
| [RFC-3203](rfc-3203-defined-fallback-sanitization.zh-CN.md)（`deferred`） | unknown fallback 与安全清理 | RFC-3202 |

### P3.3 诊断、来源与恢复状态

分析：诊断面向问题，provenance 面向数据谱系，恢复状态面向质量统计。三者关联但不能塞进同一无边界日志对象。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-3301](rfc-3301-diagnostic-taxonomy.zh-CN.md)（`deferred`） | 诊断代码、严重级别和错误边界 | RFC-2203 |
| [RFC-3302](rfc-3302-provenance-model.zh-CN.md)（`deferred`） | 文档和节点 provenance | RFC-3102、RFC-3301 |
| [RFC-3303](rfc-3303-recovery-quality-privacy.zh-CN.md)（`deferred`） | 恢复状态、聚合和隐私预算 | RFC-3302 |

## P4：来源、规则与 handler（15 RFC）

### P4.1 统一 source document 契约

分析：统一数据形状、adapter 选择策略和不可信数据边界必须独立。尤其网络/API 行为不能进入 source 的纯数据契约。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-4101](rfc-4101-source-document-contract.zh-CN.md)（`deferred`） | `SourceDocument` 中立表示 | RFC-3103 |
| [RFC-4102](rfc-4102-source-adapter-selection.zh-CN.md)（`deferred`） | adapter 探测、完整性和 DOM 回退 | RFC-4101、RFC-2202 |
| [RFC-4103](rfc-4103-source-security-test-harness.zh-CN.md)（`deferred`） | API 内容安全边界与离线测试 harness | RFC-4102、RFC-3301 |

### P4.2 handler registry 与执行生命周期

分析：handler ABI、注册校验和运行调度分别决定作者体验、构建安全和运行时确定性，适合独立演进。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-4201](rfc-4201-handler-abi.zh-CN.md)（`deferred`） | handler 输入、输出和能力声明 | RFC-3202、RFC-3303 |
| [RFC-4202](rfc-4202-handler-registry-validation.zh-CN.md)（`deferred`） | registry、版本和依赖图校验 | RFC-4201 |
| [RFC-4203](rfc-4203-handler-scheduling-idempotency.zh-CN.md)（`deferred`） | 调度顺序、防重入和失败隔离 | RFC-4202 |

### P4.3 规则 schema、编译器与运行时索引

分析：作者编写的 schema、构建产物和运行时匹配各有不同性能与安全要求。编译器是数据到索引之间的唯一信任边界。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-4301](rfc-4301-rule-schema-packaging.zh-CN.md)（`deferred`） | 规则 schema 与规则包清单 | RFC-4201 |
| [RFC-4302](rfc-4302-rule-compiler-validation.zh-CN.md)（`deferred`） | 编译、引用和冲突校验 | RFC-4301、RFC-4202 |
| [RFC-4303](rfc-4303-runtime-rule-index.zh-CN.md)（`deferred`） | URL/DOM 索引、特异性和解释信息 | RFC-4302、RFC-4203 |

### P4.4 官方规则与 handler 家族迁移

分析：这不是一次“大搬家”。先建立迁移 harness，再按语义家族迁移；每个家族具有独立证据、fallback 和 corpus，可单独回滚。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-4401](rfc-4401-family-migration-harness.zh-CN.md)（`superseded`） | 双轨迁移、diff 和切换机制 | RFC-4103、RFC-4303 |
| [RFC-4402](rfc-4402-math-family.zh-CN.md)（`deferred`） | KaTeX/MathJax/MathML/图片公式 | RFC-4401 |
| [RFC-4403](rfc-4403-code-family.zh-CN.md)（`deferred`） | 代码块、语言和行号 | RFC-4401 |
| [RFC-4404](rfc-4404-media-family.zh-CN.md)（`deferred`） | 图片、picture/srcset、lazy/noscript | RFC-4401 |
| [RFC-4405](rfc-4405-footnote-callout-family.zh-CN.md)（`deferred`） | 脚注、旁注和 callout | RFC-4401 |
| [RFC-4406](rfc-4406-platform-extractor-migration.zh-CN.md)（`superseded`） | 站点 extractor 与平台 adapter 收敛 | RFC-4402 至 RFC-4405 |

## P5：exporter 与 NPM 产品化（11 RFC）

### P5.1 兼容 Markdown exporter

分析：稳定 port、迁移渲染器和声明兼容性是三件事。只有 corpus 对比完成后，兼容 exporter 才能被称为兼容。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-5101](rfc-5101-exporter-contract.zh-CN.md)（`deferred`） | exporter 配置、结果和诊断契约 | RFC-3103、RFC-3303 |
| [RFC-5102](rfc-5102-legacy-markdown-renderer.zh-CN.md)（`superseded`） | 旧 Markdown 逻辑迁移到 Profile renderer | RFC-5101、RFC-4406 |
| [RFC-5103](rfc-5103-markdown-compatibility-freeze.zh-CN.md)（`superseded`） | corpus 兼容门禁和例外流程 | RFC-5102 |

### P5.2 exporter 能力矩阵与更多格式

分析：先定义跨格式能力语言，再分别实现方言。HTML 与 Plain Text 都是低耦合投影，可共用一份 RFC，但测试矩阵必须分开。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-5201](rfc-5201-exporter-capability-matrix.zh-CN.md)（`deferred`） | `exact/approximate/unsupported` 能力矩阵 | RFC-5101、RFC-3201 |
| [RFC-5202](rfc-5202-commonmark-gfm-exporters.zh-CN.md)（`deferred`） | CommonMark 与 GFM exporter | RFC-5201 |
| [RFC-5203](rfc-5203-obsidian-exporter.zh-CN.md)（`deferred`） | Obsidian 方言与降级 | RFC-5201 |
| [RFC-5204](rfc-5204-html-plain-exporters.zh-CN.md)（`deferred`） | 安全 HTML 与 Plain Text exporter | RFC-5201 |

### P5.3 NPM 引擎产品化

分析：公共 API、构建产物、兼容策略和发布治理分别影响使用者，不能由一个 package.json 改动隐式决定。

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-5301](rfc-5301-public-api-error-model.zh-CN.md)（`deferred`） | `read/exportDocument` 与错误模型 | RFC-5101 |
| [RFC-5302](rfc-5302-package-layout-build-targets.zh-CN.md)（`deferred`） | exports、类型和运行环境矩阵 | RFC-5301 |
| [RFC-5303](rfc-5303-version-compatibility-policy.zh-CN.md)（`superseded`） | SemVer、Profile 和 handler ABI 兼容 | RFC-5301、RFC-4201 |
| [RFC-5304](rfc-5304-release-governance.zh-CN.md)（`implemented`；依赖中的 RFC-5103 已 `superseded`，仅保留其历史治理约束） | 发布门禁、许可证、供应链与文档 | RFC-5302、RFC-5303、RFC-5103、RFC-5202 至 RFC-5204 |

## 实施规则

- 父 PRD 只有在全部必需 RFC `implemented` 且 PRD 验收通过后才能标记 `accepted`。
- RFC 只有在对应 Story A/B/C 全部通过专属测试和共同回归后才能标记 `implemented`。
- 同一父 PRD 内允许并行实现没有依赖边的 RFC，但不得绕过前置 RFC 的契约。
- RFC 实施发现需要改变父 PRD 范围时，先修改 PRD 并重新评审，不得在 RFC 中暗中扩项。
- 每份 RFC 的“开放问题”必须在状态变为 `accepted` 前清零或明确延期到新的 RFC。

## P6：独立硬分叉与内部收口

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)（`implemented`，2026-09-27 随 RFC-6201 最终收口） | 硬分叉公共入口和历史兼容目标废弃 | P6.1 |
| [RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)（`implemented`，2026-09-27 最终收口；后续仅处理独立 residual/out-of-scope） | 四大核心 contract、canonical IR、五阶段新接线和 legacy 编排退役 | P6.1、RFC-6101 |
| [RFC-6301](rfc-6301-document-drift-closeout.zh-CN.md)（`implemented`，治理性，仅基于文档证据） | 文档收口与漂移治理；不重新定义代码契约，不产生代码批次 | 引用 RFC-6201 作为执行主线（非阻塞依赖） |

## P7：Canonical 入口减法

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-7101](rfc-7101-canonical-entrypoint-consolidation.zh-CN.md)（`implemented`，2026-09-27 随 P7.1 收口） | 删除 hard-fork/public 重复边界，保留唯一 canonical API | P7.1、RFC-6201 |

## P8：Application/runtime shell 减法

| RFC | 决策 | 依赖 |
| --- | --- | --- |
| [RFC-7201](rfc-7201-application-runtime-shell-retirement.zh-CN.md)（`implemented`） | 将 `ExtractionSession` class 拆为显式 runtime record + preparation/host 函数并删除；独立 residual，不重开 RFC-6201 | P8.1、RFC-6201、RFC-7101 |
| [RFC-7301](rfc-7301-orchestrator-policy-shell-retirement.zh-CN.md)（`implemented`） | 删除未被生产使用的 policy wrapper，保留固定五阶段 runner 与 application policy | P8.2、RFC-6201、RFC-7201 |
| [RFC-7401](rfc-7401-canonical-stage-injection-shrink.zh-CN.md)（`implemented`） | 删除无生产调用者的五个 stage factory 注入，仅保留窄 runner seam | P8.3、RFC-6201、RFC-7301 |
