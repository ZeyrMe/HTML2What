# RFC-4406 Stories：平台 extractor 收敛

父 RFC：[RFC-4406](../rfc/rfc-4406-platform-extractor-migration.zh-CN.md)  | 顺序：A -> B -> C

状态：`superseded`。旧 migration inventory、platform adapter modes 和 runtime boundary 已由 RFC-6101 Story D 删除；现存 extractor 能力必须按新 SourceDocument contract 重新验收。

当前锚点：`extractor-registry.ts`、28 个 `extractors/*`、`BaseExtractor`、`tryAsyncExtractor/buildExtractorResponse`。目标边界：`src/sources/adapters/`、`src/rules/official/`、复用 handlers。

## Story A：建立 28 个 extractor 迁移清单

交付：逐个标注 URL/DOM match、contentSelector/contentHtml/API、绕过阶段、可复用 handler、fixture 和目标模块。

测试：新增 `tests/unit/extractor-migration-inventory.test.ts`，从 registry 枚举并断言每个 extractor 恰有清单/fixture/目标归属。

验收：只做盘点，不改行为；清单生成稳定。

### Story A 实现说明（已实现）

- 新增 `src/extractors/migration-inventory.ts`，冻结 28 条审阅记录：26 个 registry concrete extractor 加 `BaseExtractor` / `ConversationExtractor` 两个共享抽象支撑类。
- 每条记录固定包含 URL/DOM match 摘要、`dom/selector/html/api` 输入模式、绕过阶段、可复用 family handler、现有 fixture 和目标 adapter 模块；清单是纯数据，不导入 DOM、registry 或 extractor 实现。
- `ExtractorRegistry.snapshot()` 提供只读 concrete registration identity snapshot；`validateExtractorMigrationInventory()` 对 registry 与清单执行一对一、无缺失/重复/漂移校验，不参与运行时选择或解析。

### Story A 独立验收（已通过）

- `tests/unit/extractor-migration-inventory.test.ts`：覆盖 26 个 registry 项与 28 条总清单的一一对应、深冻结、fixture 存在性、确定性和 registry 漂移报告。
- `npm test` 与 `npm run test:jsdom` 均为 128 文件、1117 用例通过；`npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`lint:behaviors` 与 `family:manifest:check` 全部通过。

## Story B：分批迁移规则与 source adapter

交付：按纯 selector、同步 content、异步 API 三批迁移；站点特例最小化，组件语义复用 family handler。

测试：新增 `tests/integration/platform-source-adapters.test.ts`，每批至少一条成功/失败/DOM fallback；运行现有 Reddit/Twitter/YouTube/Bilibili/conversation 测试。

验收：每批独立 flag/回滚，Profile/Markdown diff 有报告。

### Story B 实现说明（已实现）

- 新增 `src/sources/platform-adapters.ts`，将 Story A 的 26 个 concrete extractor 按 `selector`（16）、`sync-content`（1）、`async-api`（9）三批声明为纯数据 descriptor。
- `buildPlatformAdapterRegistrations()` 通过注入的 `runLegacyExtractor` / `parseHtml` port 生成可直接交给 `loadSourceDocument` 的 registration；每批独立 `legacy|new` flag，`rollBackPlatformBatch()` 只回滚指定批次，DOM adapter 始终固定为最后 fallback。
- selector 与 content 输出均经过 `createLegacyExtractorSourceDocument`，失败、空内容、能力不足和 runner 异常都以闭集 `SourceLoadOutcome` 进入 DOM fallback；生产代码不导入具体 DOM、Markdown、Profile、网络或宿主全局。
- 默认表保留 legacy 模式为零行为变更，新的 source path 未接入 Defuddle 主编排，留待 Story C 收束旧双路径。

### Story B 独立验收（已通过）

- `tests/integration/platform-source-adapters.test.ts`：10 个用例覆盖三批成功、三批 runner 失败与 DOM fallback、async API 缺少 network capability、每批独立 flag、scoped rollback、全 legacy deferred，以及 Markdown/Profile source impostor 拒绝。
- 相关平台回归（Reddit/Twitter/YouTube/Bilibili/conversation）与 source fallback：9 文件、114 用例通过。
- 双 DOM 全量：linkedom 与 JSDOM 各 129 文件、1127 用例通过；`npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`lint:behaviors` 与 `family:manifest:check` 全部通过。
- Profile/Markdown diff 报告：新增 source adapter 只输出 `SourceDocument`；闭集 builder/probe 拒绝 `markdown` / `profile` 字段，测试确认拒绝路径，不产生 Markdown/Profile 伪 source。

## Story C：删除旧双路径与站点编排分支

交付：所有 extractor 进入 SourceDocument 后移除 `contentHtml/contentSelector` 直通和 `parseInternal` 站点分支；registry 只保留规则/adapter 注册。

测试：全量 fixture、extractor security/options/attributes、双 DOM 与 import-boundary 测试；新增静态测试阻止 core 导入具体 extractor。

验收：新增平台无需修改 orchestrator，旧 BaseExtractor 生产调用归零。

### Story C 实现说明（已实现）

- 新增 `src/sources/legacy-extractor-runtime.ts`，集中承载 registry、BaseExtractor 和具体 extractor 的 legacy runtime 依赖；core 只消费 `runSyncLegacyExtractor` / `runAsyncLegacyExtractor` / `runPreferredAsyncLegacyExtractor` 的冻结 execution。
- `src/defuddle.ts` 移除 `ExtractorRegistry`、`BaseExtractor` 和 `extractors/*` 直接 import；`tryAsyncExtractor` / `buildExtractorResponse` 旧方法收束为 source adapter 语义，raw extractor 的 `canExtract`、`extract`、`extractAsync` 与 `contentHtml/contentSelector` 兼容转换均留在 source runtime 边界。
- selector miss、无效 selector、HTML sanitizer、metadata/options、安全清理和 async preferred/fallback 保持原行为；具体 extractor 实现和 registry 注册表不删除，只通过 adapter 进入 core。
- `docs/generated/release/drill-report.json` 按新增 runtime bundle 重新生成，保证发布 drill 的字节级证据与当前产物一致。

### Story C 独立验收（已通过）

- `tests/integration/extractor-runtime-boundary.test.ts`：4 个用例锁定 core/orchestrator 不得直接导入 registry/具体 extractor、不得调用旧 raw extractor 方法，并验证 runtime 参数转发与冻结 execution。
- extractor stage/options/security/attributes 相关回归与边界测试通过；linkedom 全量 130 文件、1131 用例通过，JSDOM 全量同为 130 文件、1131 用例通过。
- `npm run build`、`npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:module-boundaries`、`lint:innerhtml`、`lint:behaviors`、`family:manifest:check` 和 release drill 全部通过。

## 历史收口记录（当时曾标记 RFC-4406 implemented）

- 收口结论：Story A/B/C 三个 Story 的代码、测试与文档均已完成，这是历史实现证据。当前 RFC-4406 为 `in-progress`，因为 P4.4 及其 source/runtime 边界必须按 RFC-6101 重新裁定；本次历史收口不代表当前父 RFC 已完成。
- 实现落点：
  - Story A — `src/extractors/migration-inventory.ts`（28 条冻结审阅记录，含 26 个 registry concrete extractor + `BaseExtractor`/`ConversationExtractor`），`tests/unit/extractor-migration-inventory.test.ts`。
  - Story B — `src/sources/platform-adapters.ts`（三批 descriptor、独立 `legacy|new` flag、scoped rollback、DOM fallback），`tests/integration/platform-source-adapters.test.ts`。
  - Story C — `src/sources/legacy-extractor-runtime.ts`（集中 legacy runtime 依赖），`src/defuddle.ts` 移除 registry/BaseExtractor/extractors 直接 import，`tests/integration/extractor-runtime-boundary.test.ts`。
- 迁移批次表（26 个 concrete extractor，按输入模式分三批；开放问题已解决，采用平台复杂度优先排序）：

  | 批次 | 模式 | extractor（26） | 回退 |
  | --- | --- | --- | --- |
  | 1 | `selector`（16） | xarticle、gmail、hackernews、github、linkedin、threads、bluesky、medium、c2wiki、substack、nytimes、wikipedia、mastodon、discourse、leetcode、lwn | DOM adapter 恒为最后 fallback |
  | 2 | `sync-content`（1） | bbcode-data | 同上 |
  | 3 | `async-api`（9） | twitter、xoembed、reddit、youtube、bilibili、chatgpt、claude、grok、gemini | API 失败/无 network capability 必回退 DOM |

- 验收证据：
  - RFC-4406 专属测试：`tests/unit/extractor-migration-inventory.test.ts` + `tests/integration/platform-source-adapters.test.ts` + `tests/integration/extractor-runtime-boundary.test.ts` — 3 文件 17 用例全部通过（本次收口实测）。
  - 门禁（本次收口实测）：`npm run typecheck`、`lint:types`、`lint:boundaries`、`lint:innerhtml` 通过；Story A/B/C 阶段历史记录中 `npm run build`、`lint:module-boundaries`、`lint:behaviors`、`family:manifest:check`、release drill 及双 DOM 全量（linkedom/JSDOM 各 130 文件 1131 用例）均通过。
  - 验收条款对照：28 个 extractor 均有清单/fixture/目标归属（Story A 测试断言）；`contentHtml`/`contentSelector` 历史分叉收束进 source runtime 边界（Story C 边界测试锁定 core 不再直接导入 extractor）；新增同平台站点只需在 `platform-adapters.ts` 增加纯数据 descriptor，无需修改 orchestrator。
