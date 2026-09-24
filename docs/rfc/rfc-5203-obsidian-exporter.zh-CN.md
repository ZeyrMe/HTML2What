# RFC-5203：Obsidian exporter

状态：`deferred`  | 父 PRD：[P5.2](../prd/p5-2-exporter-matrix.zh-CN.md)  | 新边界：[RFC-6201](rfc-6201-engine-contract-closeout.zh-CN.md)  | 依赖：RFC-5201

Story 拆分：[A/B/C 与测试计划](../stories/stories-5203-obsidian-exporter.zh-CN.md)

## 决策摘要

Obsidian exporter 作为独立 flavor 实现 callout、数学、脚注和必要的 wiki 语法策略；不得通过站点规则或来源判断改变输出。

## 提案

- callout type/title/fold 状态从 Profile 字段映射，未知 type 有稳定 note fallback。
- link 默认保持标准 Markdown；wiki link 转换仅由显式 option 和可验证目标触发。
- math/footnote 使用 Obsidian 支持语法，并在 capability matrix 标记限制。
- frontmatter 使用稳定 YAML serializer 与字段白名单。
- attachment 路径重写是纯函数 option，不执行下载或 storage 操作。

## 验收

- callout、math、footnote、frontmatter、wiki link 和 attachment path 有 fixture。
- 无 vault/storage API 依赖，可在 Node 独立运行。
- unknown behavior 保留可读正文并输出诊断。

## 开放问题

- wiki link 目标解析是否属于未来宿主层；首版倾向只处理调用方提供的映射。
