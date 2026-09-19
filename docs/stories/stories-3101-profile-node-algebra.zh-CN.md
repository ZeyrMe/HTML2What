# RFC-3101 Stories：Profile node 闭集与嵌套约束

父 RFC：[RFC-3101](../rfc/rfc-3101-profile-node-algebra.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/types.ts`、`standardize.ts` 允许元素、`markdown.ts` 元素分支。目标边界：`src/profile/nodes.ts` 为 DOM-free 领域模型。

## Story A：建立节点基础类型与 ID

交付：定义 `NodeId`、source location、text、document、unknown 的最小判别联合与只读 children 规则。

测试：新增 `tests/unit/profile-node-primitives.test.ts`，覆盖构造、不可变性、ID 格式和 exhaustive helper。

验收：不导入 DOM、metadata 或 exporter。

## Story B：加入 block node 闭集

交付：定义 heading/paragraph/blockquote/list/listItem/codeBlock/mathBlock/table/figure/callout/thematicBreak 的字段和 block 嵌套类型。

测试：新增 `tests/unit/profile-block-nodes.test.ts`，每种 kind 有合法构造与非法 child 类型编译期用例。

验收：不提供任意 attributes/class/style 逃生字段。

## Story C：加入 inline node 与穷尽门禁

交付：定义 emphasis/strong/delete/codeInline/mathInline/link/image/break/footnoteRef，并提供 `assertNeverProfileNode`。

测试：新增 `tests/unit/profile-inline-nodes.test.ts` 和类型负向测试，覆盖 block/inline 错误嵌套与新增 kind 未处理时编译失败。

验收：初始闭集能表达代表性现有 fixture 行为。

