# RFC-4406：站点 extractor 与平台 adapter 收敛

状态：`superseded`  | 父 PRD：[P4.4](../prd/p4-4-rule-handler-migration.zh-CN.md)  | 替代 RFC：[RFC-6101](rfc-6101-hard-fork-new-engine.zh-CN.md)  | 依赖：RFC-4402、RFC-4403、RFC-4404、RFC-4405

Story 拆分：[A/B/C 与测试计划](../stories/stories-4406-platform-extractor-migration.zh-CN.md)

废弃说明：原三批 legacy/new platform adapter、migration inventory 和 scoped rollback 已删除；保留的 extractor 算法只能通过新 SourceDocument contract 进入新管线。

> 下方迁移步骤与验收段落是历史设计/实施证据。RFC-4401 双跑、platform adapter mode 和 rollback 不再是现役执行要求；现存 extractor 只按 RFC-6201 Source contract 重新验收。

## 决策摘要

现有 extractor 按“source adapter、find rule、通用 handler、站点例外”拆解；无论来自 `contentSelector`、`contentHtml` 或 API，都进入统一后续管线。

## 迁移方法

1. 为每个 extractor 记录当前输入、输出、绕过阶段和 fixture。
2. 纯 selector 移入 rules；可复用组件语义移入家族 handler。
3. API/结构化内容转成 SourceDocument；站点专属代码只保留不可声明部分。
4. 通过 RFC-4401 双跑，逐平台切换。
5. 删除 orchestrator 中的站点分支。

## 约束

- 站点例外不能直接返回 Markdown 或绕过 validator。
- 平台 API 失败必须回退 DOM。
- 不以一个巨型“site handler”掩盖可复用组件逻辑。

## 验收

- 28 个现有 extractor 有迁移清单、fixture 和目标归属。
- contentSelector/contentHtml 历史分叉消失。
- 新增同平台站点无需修改核心 orchestrator。

## 开放问题

- 迁移批次按平台复杂度还是 fixture 覆盖度排序；accepted 前需给出批次表。

已于收口时解决：按输入模式分三批（复杂度优先），批次表见 Story 文档“最终收口记录”。
