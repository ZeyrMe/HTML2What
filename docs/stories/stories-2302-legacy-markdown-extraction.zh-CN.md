# RFC-2302 Stories：历史 Markdown 零差异迁移

父 RFC：[RFC-2302](../rfc/rfc-2302-legacy-markdown-extraction.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：约千行 `src/markdown.ts` 与 `src/frontmatter.ts`。目标边界：`src/exporters/legacy-markdown/`，机械迁移阶段不改变字符串行为。

## Story A：冻结 renderer 行为切片

交付：按 whitespace/escaping/links/images/tables/code/math/footnotes/callouts 建立独立 golden 输入集，记录仍读取 DOM/URL 的分支。

测试：新增 `tests/contract/legacy-markdown-characterization.test.ts`，每类至少一个精确字符串断言，并继续运行 `tests/markdown.test.ts`。

验收：只加测试，不改实现；测试缺口清单可追踪。

## Story B：搬迁纯格式化函数

交付：把无 DOM/source 依赖的 escaping、fence、whitespace、table formatting 移到 `src/exporters/legacy-markdown/render/`，旧入口委托调用。

测试：新增 `tests/unit/legacy-markdown-render.test.ts` 覆盖纯函数边界；原 characterization 全通过。

验收：每次搬迁一个 cohesive 子模块，禁止顺手修格式。

## Story C：切换入口并删除反向依赖

交付：完成 remaining renderer adapter，`index.full.ts`/`node.ts` 只调用 exporter port；删除旧生产入口与 URL/Document 隐式读取。

测试：运行 `tests/fixtures.test.ts`、`tests/full-bundle.test.ts`、`tests/markdown.test.ts`，209 个 golden 字节级零 diff；module-boundary 门禁通过。

验收：`src/markdown.ts` 不再是跨层入口，或被缩减为明确兼容 re-export。

