# RFC-5203 Stories：Obsidian exporter

父 RFC：[RFC-5203](../rfc/rfc-5203-obsidian-exporter.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：legacy Markdown 的 callout/math/frontmatter 行为。目标边界：`src/exporters/obsidian/`，无 vault/storage API。

## Story A：实现 callout、math 与 footnote 映射

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：Profile callout type/title/fold、math inline/block、footnote refs/defs 映射到 Obsidian 语法。

测试：新增 `tests/unit/obsidian-semantic-renderer.test.ts`，覆盖已知/未知 callout、嵌套、数学和多引用脚注。

验收：只读 Profile，不检查来源 class/站点。

### Story A 实现记录

- 生产代码：`src/exporters/obsidian/semantic-renderer.ts` 提供 DOM-free、只读 Profile visitor；callout 使用 Obsidian closed vocabulary，math 使用 `$`/`$$`，footnote 按 id/label 解析并只输出一次 definition；未知 callout 和无定义引用保留可读结果并产生诊断。
- 主 Agent 测试：`tests/unit/obsidian-semantic-renderer.test.ts`，覆盖已知/未知 callout、math inline/block、多引用/悬空 footnote 和 capability summary，`3/3` 通过。
- 独立门禁：`npm run typecheck`、`npm run lint:types`、`npm run lint:module-boundaries`、`npm run lint:innerhtml` 通过。

## Story B：实现 frontmatter、wiki link 与附件策略

交付：稳定 YAML 白名单；wiki/attachment 仅根据显式 options 与调用方映射纯转换。

测试：新增 `tests/unit/obsidian-options.test.ts`，覆盖 YAML escaping、无映射保持标准链接、路径 traversal 拒绝。

验收：不访问文件系统或 vault。

## Story C：完成 capability 与 corpus 验收

交付：补齐其余 behavior/fallback 和 diagnostics，注册内置 exporter。

测试：新增 `tests/contract/obsidian-exporter.test.ts`，使用 callout/math/footnote/Profile fixtures 生成 golden 并验证 unknown 可读降级。

验收：Node 无 DOM 环境运行，matrix 全覆盖。
