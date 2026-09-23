# RFC-2302：历史 Markdown 零差异迁移

状态：`deferred`  | 父 PRD：[P2.3](../prd/p2-3-export-boundary.zh-CN.md)  | 依赖：RFC-2301、RFC-2203

Story 拆分：[A/B/C 与测试计划](../stories/stories-2302-legacy-markdown-extraction.zh-CN.md)

## 决策摘要

将 `createMarkdownContent` 中纯表达逻辑搬入 `LegacyMarkdownExporter`；仍依赖网页上下文的逻辑先转成显式 normalized input 字段，不在迁移时改变语义。

## 迁移步骤

1. 用 corpus 锁定 whitespace、escaping、links、images、tables、code、math、footnotes、callouts。
2. 标注函数中的“网页理解”和“格式表达”分支。
3. 网页理解结果移到 normalize 的过渡字段；表达分支移入 exporter。
4. 新旧实现双跑并比较字符串与 diagnostics。
5. 全量零 diff 后删除旧入口。

## 不接受的做法

- 为了让结构更漂亮而更新全部 golden。
- exporter 通过 hidden context 重新读取 URL 或 DOM。
- 在此 RFC 顺便增加 GFM/Obsidian 特性。

## 验收

- 209 个 Markdown golden 字节级一致。
- exporter 单测覆盖所有特殊结构与未知元素 fallback。
- dependency check 通过，旧函数没有生产调用方。

## 开放问题

- 非确定性属性顺序若存在，先在 P0 固定；本 RFC 不以宽松比较掩盖。
