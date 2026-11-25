# 外部样本修复与复验记录（2026-11-25）

这是本次修复的证据快照，不是新的需求队列。运行时职责仍以 `architecture.zh-CN.md` 为准。

## 范围与方法

- 基线：`3aa0a19fee98`；复验源码：`1a8fc5c`。
- 先用既有 CRG CLI 图缩小调用链和影响测试范围，再读源码、逐阶段跟踪真实失败。图最初对应基线；修复提交后图已过期，后续结论以当前源码与执行结果为准，未擅自重建图。
- 四套固定版本语料共 681 个独立输入；不同入口/DOM 共执行 1509 次，全部成功，无超时或 worker 异常退出。成功表示返回合法 Profile，不等于正文完整或格式等价。
- HTML 在不执行脚本、不加载资源的解析器中处理；主动 fetch 被禁止。正文采用 Zyte 官方 4-gram 宏平均 precision/recall 的调和 F1，不把 F1 当通过率。
- Markdown 由 markdown-it 14.1.0（开启 HTML）解析后比较结构。Turndown 的 125 个默认选项用例与 22 个自定义选项用例分开统计；引擎没有承诺实现后者的所有自定义行为。
- DOMPurify 样本检查导出结果中的活动元素、事件属性和危险 URL 等静态标记；没有执行浏览器或 Obsidian 攻击，不构成漏洞不可利用的证明。

| 来源 | 固定提交 | 输入数 | 输入 JSON SHA-256 |
| --- | --- | ---: | --- |
| [Mozilla Readability](https://github.com/mozilla/readability) | `ab4027a8b37669745016869a37a504727992b2ba` | 130 | `32a034898face1a47e18cb15c480920142e2e922e54164f29be962605da7d9eb` |
| [Zyte article-extraction-benchmark](https://github.com/scrapinghub/article-extraction-benchmark) | `4a3bc979f76c0df73cb95fe272e2fc1b96f9f010` | 181 | `de17fc2b8c5ee789280660beccd02188a1a21e83b8d63e580479e671ec1c28e8` |
| [Turndown](https://github.com/mixmark-io/turndown) | `b86e2b18539fa4922acf7001902255e2ce5bf0b9` | 147 | `4d850612509ba4025bdf13507b7cefd45e0c2e681b792272bba40c0a1f0b2d3c` |
| [DOMPurify](https://github.com/cure53/DOMPurify) | `ae76059e4c91285e297567b898d73a0e246498d8` | 223 | `073a4637e971c06eb656314cc6b7b3f593ab82020a53acca2c63f7703b61063f` |

## 修复与提交

| 提交 | 根因及实际修复 | 检查重点 |
| --- | --- | --- |
| `e6cac20` | debug 分支改变 DOM 清理结果；统一正常与诊断路径的内容行为 | 公开 read、Profile、五格式输出一致 |
| `7807c11` | 失败 MathML 被当成 TeX，固定代码围栏可逸出；改为字面代码并共用自适应围栏 | 数学/代码 payload，全部安全样本双 DOM |
| `cc5d593` | 脚注单遍映射处理不了向前/交叉引用，连字符标签被截断；先完整建立定义映射，再规范化，缺失定义保留可读标记 | 前后/重复/交叉引用，Wikipedia 379 个定义 |
| `7295107` | language/image 在提取层传递中丢失，高清封面桥未接线；贯通数据与升级结果 | 七个元信息字段、高清封面与内联去重 |
| `c191f7b` | Profile 缺少列表 start，渲染重复缩进，代码被 trim；schema 1.1 保留编号和空白、共用列表渲染原语 | 1.0 输入仍可消费，多段/嵌套列表、空白、五格式 golden |
| `4bf3271` | 短列表被当成博客元信息；要求具体元信息证据，保护嵌套结构 | 内容列表保留，真实日期/阅读时长清理 |
| `0317808` | pagination/article-header 子串匹配误删正文容器；根据连续段落消除特定歧义 | 正文、分页控制、短页头、广告正反例 |
| `6b113d6` | 放宽清理仅按字数接受推荐链接；stage 测量链接文本占比，策略拒绝已有正文被更偏向链接的候选替换 | 保留触发顺序/取消/hidden 共用门，保留索引页与空结果恢复 |
| `6c207b2` | 裸文本正文没有语义 selector，BODY 被导航字数抬高；增加唯一直接正文分支回退 | Jaraguá；多分支、隐藏与导航诱饵 |
| `7d11fd9` | 上项外部复查发现普通 div 的长版权声明遮蔽正文；已有外部分支长段落时禁止聚焦 | Salon 恢复原结果，同时保留 Jaraguá 修复 |
| `1a8fc5c` | Profile builder 丢弃转换 issue/资源截断信息；接到既有 read diagnostics，固定消息、去重、有上限 | 降级原因、无原文/凭证引用、开关不改变内容 |

`6c207b2` 的外部逐页检查结果在提交后才返回并发现 Salon 回归，因此随后单独修复并提交 `7d11fd9`。这不是所有块都在首次检查即通过的记录；最终复验已包含该修复。

## 外部结果

正文总分在 LinkeDOM 与 JSDOM 保留四位小数后相同；下表使用 LinkeDOM。逐页比较发现一个差异：CNET 在 LinkeDOM 多保留图片替代文字 `Steven Musil mugshot`，该页 F1 为 0.9365，JSDOM 为 0.9386。Zyte 逐页正文文本相同；不把总分相近描述成所有输出逐字一致。

| 指标 | 基线 | 修复后 |
| --- | ---: | ---: |
| Readability 正文 F1 | 0.9282 | 0.9294 |
| Readability 合法结果 | 129/130 | 130/130 |
| Zyte 正文 F1 | 0.9303 | 0.9447 |
| Zyte precision / recall | 0.8953 / 0.9681 | 0.9127 / 0.9791 |
| Turndown 底层默认用例语义相同 | 106/125 | 113/125 |
| Turndown 公开 read 默认用例语义相同 | 102/125 | 112/125 |
| Obsidian 静态风险标记（LinkeDOM / JSDOM） | 6 / 1 | 0 / 0 |

HTML、CommonMark、GFM 的静态风险标记在最终两套 DOM 中也均为 0。Turndown 既有语义相同用例没有回归。

独立 Zyte 数据上，同轮 Readability 对照 F1 为 0.9520，引擎仍低于对照。Mozilla Readability 自带期望输出与该项目实现具有同源性，其对照 F1 为 1.0000，不据此推断跨站泛化能力。

主要失败页的单页 F1：Smithsonian `0.0131 → 1.0000`，Jaraguá `0.2241 → 0.8950`，JPost `0.2486 → 0.5038`，NYPost Taliban `0.9038 → 0.9861`。JPost 的字数型重试恶化已阻止，但最初候选内仍有推荐元信息，未宣称整页清理已完美。

## 逐页退步与尚存边界

- 4 个 Readability、7 个 Zyte 页面 F1 下降超过 0.001；这些页面正文 recall 未下降，差异为额外保留文字。包括 CNET 播放器菜单、QQ/Yahoo 导航、LiveScience 推荐链接、Billboard 社交链接、Practical Horseman/Dealbreaker 菜单，以及 Wday 页头标题/摘要和图片说明。
- 这些额外内容主要暴露“短列表应保留”后的噪声识别不足，以及页头正文保护带来的保留范围。不能恢复“短即删除”来提高分数，否则再次丢失普通提纲与嵌套列表。后续应以明确的导航/推荐结构或消费者站点规则处理；多语言、未标记导航仍是质量边界。
- Turndown 底层仍有 12/125 个默认用例结构不同；公开 read 有 13/125 个不同。涉及属性换行、Unicode/内联空白、空元素、段落列表表现，以及正文清理主动删除标题/分隔线等。字符串差异、TeX 与渲染 MathML 的文字差异，不直接视为漏洞或正文丢失。
- Profile 当前保留有序列表 start 的 `0..999999999` 整数范围；不承诺 reversed、逐项 value 或 checkbox 状态的完整列表语义。已接线的 checkbox/非法 start 降级会告知调用方。
- 已有资源限额不会因此变成“不完整即失败”；可用的合法 Profile 仍能成功返回，诊断指出截断或不可表达内容。没有按字数引入新的成功/失败阈值。
- 本次没有运行长期堆内存压力/泄漏证明；样本 worker 轮换控制了评测资源，但不能据此声称引擎无内存泄漏。

## 工程验证与复查入口

- Node 全量：312 文件、2261 项通过。JSDOM：312 文件、2260 项通过、1 项既有跳过。
- `typecheck`、五项 lint、build、size、release drill/check 通过。
- `npm run release:pipeline -- --golden-base 3aa0a19fee98` 全流程通过，包括离线打包/干净安装、Node/browser/CLI 消费验证。最初未传 base 的执行被门禁拒绝，补齐实际基线后重跑通过，没有绕过 golden gate。
- `npm audit --json --registry=https://registry.npmjs.org`：根与 website 全部锁定依赖均报告 0 项已知漏洞（2026-11-25）；这不是未知漏洞保证。默认 npmmirror 缺少审计端点，未把 404 当成审计通过。
- golden 的唯一有意变更是列表/代码语义：20 个 fixture、57 个格式输出；Profile 去掉版本/来源差异后仅代码空白/start 变化。解释位于 `generated/release/golden-explanations.json`。
- 四套完整外部语料没有复制进普通测试目录；小型回归用例针对真实根因。外部全量属于需要时运行的评估，普通单测不下载网站或扩大成完整第三方语料镜像。

本机原始基线在 `/tmp/html2what-external-eval-20261125/`，修复后输入、harness、逐页 JSONL、计分结果和 summary 在 `/tmp/html2what-repaired-eval-20261125/`。这些是临时复查产物，未作为可永久引用的包资产。

修复后完整复查命令（需保留上述本机 harness、依赖及固定版本来源）：

```sh
npx tsc --project tsconfig.node.json --outDir /tmp/html2what-repaired-eval-20261125/engine
node /tmp/html2what-repaired-eval-20261125/run.cjs readability:linkedom zyte:linkedom turndown:linkedom dompurify:linkedom readability:jsdom zyte:jsdom dompurify:jsdom turndown-public:linkedom turndown-public:jsdom
python3 /tmp/html2what-repaired-eval-20261125/analyze.py
```
