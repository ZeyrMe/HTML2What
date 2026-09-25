# RFC-5203 Stories：Obsidian exporter

父 RFC：[RFC-5203](../rfc/rfc-5203-obsidian-exporter.zh-CN.md)  | 顺序：A -> B -> C

历史锚点：legacy Markdown 的 callout/math/frontmatter 行为。目标边界记录：`src/exporters/obsidian/`，无 vault/storage API。

父 RFC 当前命运：`deferred`。以下 Story 的局部实现记录不代表 RFC-5203 已完成；Obsidian exporter 必须在 RFC-6201 exporter contract 完成后重新验收。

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

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：稳定 YAML 白名单；wiki/attachment 仅根据显式 options 与调用方映射纯转换。

测试：新增 `tests/unit/obsidian-options.test.ts`，覆盖 YAML escaping、无映射保持标准链接、路径 traversal 拒绝。

验收：不访问文件系统或 vault。

### Story B 实现记录

- 生产代码：`src/exporters/obsidian/options.ts` 提供固定 claim whitelist 的 YAML frontmatter、显式 URL→vault target wiki-link mapping，以及 attachment path mapping/folder policy；路径检查 fail-closed，拒绝绝对路径、反斜杠、控制字符、traversal 与 percent-encoded traversal，不触碰 filesystem/vault/storage。
- 主 Agent 测试：`tests/unit/obsidian-options.test.ts`，覆盖 YAML escaping 与 confidence 选择、mapping copy、显式映射、标准链接保留及 unsafe path diagnostics，`3/3` 通过。
- 独立门禁：`npm test`、`npm run test:jsdom` 均 `147 files / 1247 tests`；`npm run typecheck`、`npm run lint:types`、`npm run lint:boundaries`、`npm run lint:module-boundaries`、`npm run lint:innerhtml` 通过。

## Story C：完成 capability 与 corpus 验收

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

交付：补齐其余 behavior/fallback 和 diagnostics，注册内置 exporter。

测试：新增 `tests/contract/obsidian-exporter.test.ts`，使用 callout/math/footnote/Profile fixtures 生成 golden 并验证 unknown 可读降级。

验收：Node 无 DOM 环境运行，matrix 全覆盖。

### Story C 实现记录

- 生产代码：`src/exporters/obsidian/exporter.ts` 组合 semantic renderer 与 Story B 的 frontmatter、wiki-link、attachment policy；安全映射诊断保持可查询且不丢正文。
- 注册接线：独立 `obsidian` format 与 `formats.markdown.flavor: 'obsidian'` 路由均进入静态 registry，未引入 vault/storage API。
- 主 Agent 测试：`tests/contract/obsidian-exporter.test.ts`，验证 callout/math、wiki-link/attachment 映射和 unsafe target fallback，`2/2` 通过。
- 独立门禁：Node/JSDOM 全量 `150 files / 1253 tests`，`npm run typecheck`、类型/行为/DOM/模块边界及 innerHTML 门禁通过。
