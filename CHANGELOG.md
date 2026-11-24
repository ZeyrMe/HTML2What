## Unreleased — HTML2What 独立引擎

- 包身份改为 `html2what-engine`，CLI 改为 `html2what`，仓库链接指向 HTML2What；暂保留来源基线版本 `0.19.4`，不表示本 fork 已发布。
- 公共入口统一为根、`/node`、`/browser` 的 `read` / `exportDocument`，Node 默认 parser 延迟加载并共用读取校验边界。
- 接入 `SiteRule[]` 和 CLI `--rules`，支持匹配、正文选择和删除，复杂恢复由内置 handler 承担。
- 删除未接入生产的规则编译/索引框架、平行 source 选择、质量/隐私汇总、示例 handler、重复 fallback 和旧 Markdown 提取选项。
- 独立 tarball 消费验证覆盖 Node、browser 和真实 CLI；现役架构与历史设计分开维护。
- 保持现有 Profile/exporter golden 基线。本轮不包含评分、提取算法或性能调优。

以下为继承的上游版本记录。

## 0.19.4

- Fixed metadata and content extraction inconsistencies between linkedom and JSDOM, including missing site names and dates removed from email headers.
- Fixed lowercase heading serialization with linkedom.
- Fixed backticks escaped inside code blocks and fences ending prematurely (#359).
- Fixed unwanted spaces around inline code, superscripts, subscripts, typographic quotes, and dashes (#379, #364).
- Preserved MathML in arXiv equation tables (#376) and made the MathML converter a required dependency (#385).
- Preserved declarative shadow DOM content.
- Fixed YouTube transcript selection to prefer the default caption language over translations (#370).
- Fixed the CLI hanging after failed fetches.
- Hardened HTML sanitization for templates and unsafe content roots, and escaped C2 wiki source.
- Updated dependencies and added JSDOM coverage to CI.
