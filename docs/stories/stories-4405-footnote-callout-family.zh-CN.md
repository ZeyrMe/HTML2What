# RFC-4405 Stories：脚注、旁注与 callout 家族

父 RFC：[RFC-4405](../rfc/rfc-4405-footnote-callout-family.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/stages/normalize/footnotes.ts`（原 `elements/footnotes.ts`，约 1.4k 行，已迁入 normalize-stage 边界）、`src/stages/recover/callouts.ts` + `src/handlers/callouts/`（原 `elements/callouts.ts` 已于 RFC-6201 P6.1 删除，零消费退役，fail-closed 证据 `tests/contract/legacy-callout-retirement.test.ts`）、`adoptExternalFootnotes`。目标边界：`src/handlers/footnotes/` 与 `callouts/`，共享 Profile refs 而不互相导入实现。

## Story A：实现 footnote reference reader

交付：识别 anchor/sup/inline/sidenote refs，生成候选 ID/label/order，不移动定义。

测试：新增 `tests/contract/footnote-reference.test.ts`，覆盖多引用、数字 anchor、方程误报和各现有 ref fixture。

验收：reader 只读且可重复。

### Story A 实现说明（已实现）

- 新增 `src/handlers/footnotes/evidence-contracts.ts` 与 `evidence-reader.ts`，通过 RFC-4201 `DomElement` port 只读识别 anchor、sup、inline、sidenote reference，输出候选 `candidateId`、label、marker、稳定 order 和结构证据。
- 候选与非候选显式分离：方程/定理等交叉引用、opaque numeric anchor、definition backlink 与裸数字 sup 分别进入拒绝结果；`pre/code/script/style` 子树不会被扫描。定义移动、双向链接与 backref 生成保留给 Story B。
- reader 为 engine-internal 模块，不接入公共 API，不依赖 linkedom/JSDOM 或宿主全局；超过节点预算与非元素输入 fail-closed。

### Story A 独立验收（已通过）

- `tests/contract/footnote-reference.test.ts`：20 个测试，覆盖多引用、数字 anchor、sup/inline/sidenote、方程误报、backlink、重复读取、protected subtree 与 fail-closed；linkedom/JSDOM 双后端均通过。
- 独立回归：`npm test` 与 `npm run test:jsdom` 均为 125 文件、1099 用例通过；typecheck、类型/DOM/module-boundary、innerHTML、behavior 与 family manifest 门禁通过。

## Story B：恢复定义与外部脚注区

交付：定位隐藏/正文外定义、建立双向关系和保护状态，缺失/重复产生诊断。

测试：新增 `tests/contract/footnote-definition.test.ts`，覆盖 hidden section、external labeled、sidenote、duplicate/missing；运行全部 footnotes fixtures。

验收：过滤后无悬空引用，backref 不写入正文语义。

### Story B 实现说明（已实现）

- 新增 `src/handlers/footnotes/definition-contracts.ts`、`definition-reader.ts` 与 `recover-handler.ts`（`footnote.recover`，`recover` 阶段，engine-internal，未接入 orchestrator）。复用 Story A `readFootnoteReferences`，定位 list-item、external labeled、hidden（attribute 层）与 sidenote 定义及定义区容器 root。
- 引用与定义建立双向关系：稳定共享 id 写入 `data-defuddle-footnote-id`，状态写入 `data-defuddle-footnote`（`ref`/`definition`/`definition-root`/`dangling`/`duplicate-definition`）；定义与 root 以 `verbatim` 保护标记返回（related root 信号留给 Story C）。
- 缺失定义产生 `NORMALIZE_FOOTNOTE_DANGLING`；重复定义新增闭集代码 `NORMALIZE_FOOTNOTE_DUPLICATE`（首定义胜出，不静默覆盖）；定义内 backlink 元素被摘除，显示符号不进入正文语义。
- 幂等（root `data-defuddle-footnote-scan=done`）、确定性（文档序）、fail-closed（reader 失败/抛错→`PIPELINE_RECOVER_FAILED`+保护），无 linkedom/JSDOM/浏览器全局依赖。

## Story C：实现并切换 callout handler

交付：映射 GitHub/Bootstrap/Obsidian/Hugo type/title/content，未知类型降级；切换脚注/callout 家族。

测试：新增 `tests/contract/callout-handler.test.ts`，覆盖三类已知与 unknown；运行 bootstrap/hugo/obsidian fixtures 和全量 golden。

验收：视觉 class 不进入 Profile，footnote/callout 可独立禁用测试。

### Story C 实现说明（已实现）

- 新增 `src/handlers/callouts/evidence-contracts.ts`、`evidence-reader.ts` 与 `recover-handler.ts`（`callout.recover`），通过 RFC-4201 `DomElement` port 识别 GitHub markdown alert、Bootstrap alert、Obsidian publish callout、Hugo/Docsy admonition 与 `aside.callout-*`。
- 统一重建 `callout` / `callout-title` / `callout-content` 结构；type 使用闭集 kind，未知类型降级为 `note` 并产生 `NORMALIZE_CALLOUT_UNKNOWN_KIND`。标题优先级固定为显式标题元素、`data-callout-title`、kind 默认标题，视觉 class 不进入最终语义。
- Obsidian 折叠状态转换为 `data-callout-fold`，移除折叠图标并清除 `display:none`，以 `verbatim` protection 保留隐藏内容；handler 对重复运行幂等，对 detached root fail-closed。
- `recoverCalloutFamily` 已替换 legacy `standardizeCallouts`；旧实现 `src/elements/callouts.ts` 已于 RFC-6201/P6.1 在零消费验证后整体删除（无转发壳/兼容别名，`tests/contract/legacy-callout-retirement.test.ts` 锁定）；`recoverFootnoteFamily` 对整个 content root 单次扫描，使跨分支引用与外部定义建立关系。脚注定义仍由既有标准化逻辑输出，engine-internal marker 不进入 Profile。

### Story C 独立验收（已通过）

- `tests/contract/callout-handler.test.ts`：9 个测试覆盖 GitHub、Bootstrap、Hugo、aside、unknown、标题优先级、Obsidian collapsed、视觉 class、保护、幂等与 detached fail-closed；linkedom/JSDOM 双后端均通过。
- `tests/contract/footnote-definition.test.ts`：6 个测试覆盖定义恢复及 root-wide family switch；linkedom/JSDOM 双后端均通过。
- 独立回归：`npm test` 与 `npm run test:jsdom` 均为 127 文件、1114 用例通过；`npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`lint:behaviors` 与 `family:manifest:check` 全部通过。

## 历史实现记录（当前 RFC 已延期）

- Story A/B/C 的实现和独立测试结果保留为历史证据；当前 [RFC-4405](../rfc/rfc-4405-footnote-callout-family.zh-CN.md) 状态为 `deferred`，因此本 pack 不再声称父 RFC 已完成。脚注与 callout 能力后续必须按 RFC-6201 的 Source/Profile/Exporter contract 重新验收。
- 代码与测试证据：`src/handlers/footnotes/`（`evidence-reader.ts`、`definition-reader.ts`、`recover-handler.ts`）与 `src/handlers/callouts/`（`evidence-reader.ts`、`recover-handler.ts`）已落地；专属测试 `tests/contract/footnote-reference.test.ts`（20 例）、`tests/contract/footnote-definition.test.ts`（6 例）、`tests/contract/callout-handler.test.ts`（9 例）均在 linkedom/JSDOM 双后端独立通过，Story C 亦可独立验证。
- 门禁证据：`npm test` 与 `npm run test:jsdom` 全量回归通过（127 文件、1114 用例）；`npm run typecheck`、`npm run lint:types`、`npm run lint:boundaries`、`npm run lint:module-boundaries`、`npm run lint:innerhtml`、`npm run lint:behaviors`、`npm run family:manifest:check` 全部通过。
- 验收要点达成：过滤前恢复隐藏/正文外脚注与 GitHub/Bootstrap/Obsidian/Hugo callout；视觉 class 仅作为证据，未进入 Profile；未知 callout kind 降级为 `note` 并产生 `NORMALIZE_CALLOUT_UNKNOWN_KIND`；缺失/重复定义分别产生 `NORMALIZE_FOOTNOTE_DANGLING`/`NORMALIZE_FOOTNOTE_DUPLICATE`；legacy `standardizeCallouts` 已被 `recoverCalloutFamily` 替换，过滤后引用不悬空。
