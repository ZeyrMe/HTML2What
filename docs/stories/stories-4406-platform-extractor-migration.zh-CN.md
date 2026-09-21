# RFC-4406 Stories：平台 extractor 收敛

父 RFC：[RFC-4406](../rfc/rfc-4406-platform-extractor-migration.zh-CN.md)  | 顺序：A -> B -> C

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

## Story C：删除旧双路径与站点编排分支

交付：所有 extractor 进入 SourceDocument 后移除 `contentHtml/contentSelector` 直通和 `parseInternal` 站点分支；registry 只保留规则/adapter 注册。

测试：全量 fixture、extractor security/options/attributes、双 DOM 与 import-boundary 测试；新增静态测试阻止 core 导入具体 extractor。

验收：新增平台无需修改 orchestrator，旧 BaseExtractor 生产调用归零。
