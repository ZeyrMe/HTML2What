# HTML2What 当前架构与完成边界

> 现役架构，更新于 2026-11-26。使用方式与规则格式以根目录 [README](../README.md) 为准；类型契约在 `src/api/contracts.ts`。PRD/RFC/Story 与日期审计是历史决策和证据，不再组成待执行的迁移清单。

## 目标与本轮完成条件

把网页输入变成有限、可验证、可重复导出的规范文档。产品入口是 `read` 与 `exportDocument`，中间真相是 Document Profile。

本轮“搭好架子”的完成条件：

- 公共入口有一致的校验和结果契约，Node 只补默认 parser，browser 由宿主提供 DOM。
- application 拥有运行态、source 选择、重试和回退，stage 拥有提取算法。
- 放宽清理的重试除字数条件外，还比较 stage 测得的链接文本占比：已有正文时，不接受链接占多数且占比更高的候选；空结果恢复和专用索引页重试保持各自语义。
- 声明式站点规则能经正式 API 与 CLI 生效，复杂恢复仍归内置 handler。
- 所有来源在 read 边界汇成一次经过校验的 Profile；exporter 不读取源 DOM。
- 删除没有生产接线且无独立工程检查用途的框架与旧选项。
- 独立包能在仓库外安装并使用，当前文档不再混入未来设计。
- 正文语义经 Profile 贯通五种导出；有意的输出变化由结构测试和 golden 差异说明验证，不借机调整评分或性能。

上述范围已实现。引擎代码仍包含从上游继承的提取经验和必要的内部接线，不以“全部重写”作为完成标准。后续只有实际页面失败、接入需求或可测量的性能问题才产生新工作。

## 实际调用链

```text
html2what-engine / html2what-engine/node / html2what-engine/browser
  -> api/read：校验 options、rules、URL、Document 输入和所有权
  -> application/extract：创建请求运行态，协调 source / attempt policy
       -> DOM：find -> recover -> filter -> normalize -> internal export
       -> 平台内容：source adapter -> normalize/sanitize -> internal content
  -> stages/normalize/build-content：一次构建并校验 Profile
  -> ReadResult

ValidatedDocumentProfile
  -> api/export -> exporters/{commonmark,gfm,obsidian,html,plain}
  -> success / lossy / failure
```

五阶段 runner 的 `export` 是内部内容结果封装；公共 `exportDocument` 是 Profile 到目标格式的渲染。二者职责不同，内部 HTML 仍是通往 Profile 的过渡产物，不是第二套公共响应。

平台 extractor 已经拿到可用内容时，允许跳过 DOM 定位和过滤步骤；这些路径仍汇入同一个 Profile builder。不能把固定 runner 的顺序误写成所有平台内容必经所有 DOM 算法。

## 模块职责

| 模块 | 当前责任 | 不应承担 |
| --- | --- | --- |
| `src/api/`、`src/node.ts`、`src/browser.ts` | 公共校验、环境 parser 接入、结果与导出入口 | 页面算法、规则订阅 |
| `src/application/` | 请求运行态、attempt/source policy、阶段接线、最终内容选择 | Profile 渲染、站点专用变换 |
| `src/sources/`、`src/extractors/`、`src/extractor-registry.ts` | 统一来源契约、平台内容或 selector 获取、DOM 回退 | 自建 Profile、格式化最终 Markdown |
| `src/core/pipeline/` | 固定阶段契约、执行、取消与可观测性 | 站点策略、application 重试策略 |
| `src/stages/find/` | 定位正文边界 | exporter |
| `src/stages/recover/`、`src/handlers/` | 过滤前抢救 math/code/callout/footnote/media 等语义 | 执行宿主规则代码 |
| `src/stages/filter/` | 显式规则删除、安全及杂讯过滤 | 定义输出格式 |
| `src/stages/normalize/` | DOM 规范化、受限 adapter、canonicalizer、Profile builder | 平台请求、exporter 反向依赖 |
| `src/rules/` | 声明式数据契约、校验、匹配、少量内置 selector 数据 | 编译器、缓存索引、动态 handler、存储 |
| `src/profile/` | DOM-free 文档类型、安全策略与校验 | 抓取和 DOM 识别 |
| `src/exporters/` | 从 Profile 渲染五种格式，报告降级 | 读取网页、猜站点、应用用户规则 |
| `src/diagnostics/` | 真实运行中的诊断、来源和删除事件脱敏 | 维护未接线的平行质量汇总 |

recover 放在 filter 前，用来保存可能被隐藏元素/属性清理删除的语义。完整规范化放在过滤后，仍保留评分与站点识别所需的原始指纹。

Profile 的校验与不透明品牌归 `profile/validation/validated-profile.ts`，不依赖 exporter。导出选项和组合请求校验归 `api/export-validation.ts`，由 API 边界组合 Profile 校验与 exporter 契约。模块门禁同时检查 exporter 向外的依赖和 Profile 对消费者的反向依赖。

## 文档内容模型与保真边界

当前生成 Schema 2.0，仍保留 27 种节点。Profile 保存标题等已知 metadata claims、按阅读顺序的正文树、可选脚注定义和已知 HTTP(S) 来源 `sourceUrl`。资源地址直接在图片和媒体节点上；不建设资源总表或原始 HTML 存储。`resources` / `diagnostics` 仅接受空占位，可省略；运行诊断属于 read/export 结果。来源追踪可省略，显式提供的追踪引用必须闭合。

- 表格的行和单元格是内部数据结构，保留表题、行分区、表头身份、行列跨度和块内容。HTML 保留结构；Markdown 对简单带表头表格使用管道语法，对复杂或无表头表格使用受限 HTML。纯文本按阅读顺序保留表题和单元格文字。
- 任务状态放在 `listItem.checked`，缺失表示普通列表项。只读取属于该列表项的前导 checkbox；正文中的字面 `[x]` 不推断为任务。GFM/Obsidian 使用任务语法，其余输出保留可读状态。
- 脚注定义贯通保存与五种导出。Obsidian 保留原生脚注，HTML 建立引用锚点，CommonMark/GFM/纯文本保留编号及定义正文。表格 HTML 回退中的引用保留可读编号，避免指向并未生成的脚注锚点。
- 内部链接只绑定实际存活的正文节点，存为 `link.targetId`。HTML 和 Markdown 显式生成安全锚点；Markdown 报告 HTML 依赖。缺失目标保留可读文字并报告降级；外部 Profile 的悬空引用会被拒绝。
- 提示块保留自定义标题。Obsidian 保留折叠标记，HTML 使用受限 details/summary，其余格式展开并报告折叠语义降级。

已保存的 Schema 1.0–1.2 在验证边界转换旧表格，生成当前节点结构；不新增旧运行时或第二条转换链。新表格不能标成 1.x，2.0 也不接受旧表格形状。Schema 是数据版本，与 npm 包版本独立。旧消费者不能读取新表格；需要新消费者后再写入 2.0，回滚时保留原始 1.x 数据或原网页，不能把新表格改版本号伪装成旧格式。

本轮明确不扩展音频、文献引用、编辑批注、任意样式、页面布局、交互表单、归档或回写模型。`details/summary`、术语定义列表先保留可读内容和顺序；仍可能受到页面正文范围判断影响，不声称所有网页结构都无损。

## 规则放在哪里

宿主把 `SiteRule[]` 交给 `read`；CLI 只负责读取 JSON 文件。规则模块不认识浏览器扩展、文件系统、远程订阅或存储。

- 匹配：hostname、path prefix、必需 selector、禁止 selector。
- 动作：有序正文 selector 和删除 selector。
- 顺序：第一个存在的正文 selector 获胜，所有有效匹配的删除项合并。
- 保护：在工作副本上执行，不能删除 document/body、已选正文根及其祖先。
- 优先级：有效宿主规则使用 DOM 路径，平台获取和质量重试不能覆盖显式选择。
- 失效处理：仅正文规则失配时恢复普通提取；可选诊断说明规则是否采用、正文是否缺失。
- 校验：输入为闭集纯数据，所有 selector（含未匹配规则）按注入 DOM 的语法检查；无效输入在接管 source 前失败。
- 内置复用：LeetCode 正文 selector 已放入 `rules/built-in.ts` 并由 extractor 使用；其他复杂平台逻辑保留原有实现，不强行套成规则 DSL。

没有单独的 `loadRulePackage` 公共接口；也没有规则编译、冲突求解、版本链接或运行时索引。旧实现未接入生产，已删除。规则格式和调用示例只在 README 维护。

## 工程资产与运行时的区别

以下模块用于可执行工程检查，并非另一条生产提取链：

- `profile/behaviors/{contract,registry,initialDescriptors,matrix}.ts`：行为覆盖和 `lint:behaviors` 的输入。
- `exporter-capabilities.ts` 与 `exporters/capabilities/` 中的注册表/汇总：验证格式覆盖和降级策略。
- `handlers/validation.ts`：测试内置 handler 结果契约，未作为动态 handler 装载器。

这些模块有明确检查调用者，因此保留。未使用的 source selection/orchestrator、示例 handler、重复 defined fallback、质量/隐私汇总已退役；实际安全边界、删除诊断脱敏和标准 DOM unknown handler 继续工作。旧 `markdown` / `separateMarkdown` 提取选项已删除，输出格式只属于导出请求。

## 消费与交付边界

包名 `html2what-engine`，命令名 `html2what`；仅导出根、`/node`、`/browser`。保留 MIT 版权和 [上游来源记录](attribution.md)，包仓库指向 HTML2What。版本暂沿用来源基线 `0.19.4`，不能据此推断 fork 已发布到 registry。

Node 接收 Document 或字符串；字符串可使用 optional linkedom，也可由宿主注入 parser。browser 无默认 DOM parser，字符串必须注入 `parseHtml`。不要求消费者使用指定 DOM 实现；兼容性以标准 DOM 子集和两套后端回归证明。

`website/` 保留上游 HTTP/playground 接入，作为独立 npm 子项目，不进入引擎 tarball。其托管、计费、域名与商业页面不属于本轮产品化验收；本仓库未据此部署或确认任何线上服务。扩展 UI、picker、storage、权限和订阅更新属于独立消费者。

## 验收和后续推进

当前验收包括严格类型检查、五项 lint、Node/JSDOM 全量测试、209 页面 × 五格式 manifest、包构建和大小门禁、发布元数据、离线 tarball 安装及 Node/browser/CLI 外部消费。命令顺序见 README，发布过程见 [runbook](release-runbook.md)。普通测试不得自动更新 golden。

之后按实际交付需求推进：

1. 宿主接入：通过发布包边界读取和导出，验证目标页面，宿主自行管理规则。
2. 具体失败：补最小 fixture，定位到 source/规则/handler/stage/exporter，修复后回归并提交。
3. 优化：只有可测量的耗时、体积或维护痛点才做专项改造；不能以迁移历史中的“待替换”自动发起新框架。

每块工作应说明调用入口、使用结果与验收方式。没有调用者、没有已确认需求的抽象不进入生产源码。按“完成一块 → 检查并修复 → 提交 → 下一块”推进，不继续按文件数量计算进度。
