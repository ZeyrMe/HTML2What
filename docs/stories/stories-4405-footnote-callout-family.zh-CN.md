# RFC-4405 Stories：脚注、旁注与 callout 家族

父 RFC：[RFC-4405](../rfc/rfc-4405-footnote-callout-family.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`elements/footnotes.ts`（约 1.4k 行）、`elements/callouts.ts`、`adoptExternalFootnotes`。目标边界：`src/handlers/footnotes/` 与 `callouts/`，共享 Profile refs 而不互相导入实现。

## Story A：实现 footnote reference reader

交付：识别 anchor/sup/inline/sidenote refs，生成候选 ID/label/order，不移动定义。

测试：新增 `tests/contract/footnote-reference.test.ts`，覆盖多引用、数字 anchor、方程误报和各现有 ref fixture。

验收：reader 只读且可重复。

## Story B：恢复定义与外部脚注区

交付：定位隐藏/正文外定义、建立双向关系和保护状态，缺失/重复产生诊断。

测试：新增 `tests/contract/footnote-definition.test.ts`，覆盖 hidden section、external labeled、sidenote、duplicate/missing；运行全部 footnotes fixtures。

验收：过滤后无悬空引用，backref 不写入正文语义。

## Story C：实现并切换 callout handler

交付：映射 GitHub/Bootstrap/Obsidian/Hugo type/title/content，未知类型降级；切换脚注/callout 家族。

测试：新增 `tests/contract/callout-handler.test.ts`，覆盖三类已知与 unknown；运行 bootstrap/hugo/obsidian fixtures 和全量 golden。

验收：视觉 class 不进入 Profile，footnote/callout 可独立禁用测试。

