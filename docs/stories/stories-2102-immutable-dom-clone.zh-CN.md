# RFC-2102 Stories：不可变输入与 DOM clone

父 RFC：[RFC-2102](../rfc/rfc-2102-immutable-dom-clone.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`Defuddle.parse()`、`parseInternal()`、`_normalizeAttributes`、`_resolveNoscriptImages`、`removeImages`。目标边界：clone 能力属于 `src/dom/` adapter，core 只持有 port。

## Story A：定义 clone port 与双后端 adapter

交付：新增 `src/dom/contracts.ts` 与 `src/dom/clone-document.ts`，定义 `DomDocumentInput -> DomDocument` 所有权转换；实现标准 DOM 结构 adapter，不导入具体 JSDOM/linkedom 类。

测试：新增 `tests/contract/dom-clone.test.ts`，在 linkedom/JSDOM 覆盖 doctype、head、base URL、template/noscript 和 script 不执行。

验收：clone 失败返回 typed error；无回退修改原文档。

## Story B：把 clone 提前到所有变异之前

交付：重排 `src/defuddle.ts` 入口，使 srcset/lazy image/removeImages/mobile styles 全部只收到 working document；删除 clone 前写操作。

测试：扩展 `tests/no-mutate-live-doc.test.ts`，加入 `srcSet`、lazy attributes、`noscript` 与 `removeImages: true` 用例。

验收：同一 Document 连续 parse 两次结果一致；现有 fixture 零 diff。

## Story C：建立不可变性与性能门禁

交付：新增测试 helper 对关键属性、节点数和序列化 before/after 做结构比较；在 profile timing 中独立记录 clone。

测试：新增 `tests/contract/live-dom-immutability.test.ts` 批量跑代表性 fixture；扩展 `tests/perf.test.ts` 记录 clone 时间/内存预算。

验收：linkedom/JSDOM 均通过；性能超预算只优化 adapter，不降低不可变保证。

