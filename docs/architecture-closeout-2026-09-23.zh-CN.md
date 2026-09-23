# 架构与交付状态收尾审计（2026-09-23）

本记录是当前代码、运行态和 PRD/RFC/Story 状态的唯一收尾快照。它不把局部实现或测试通过扩大解释为阶段完成。

> 规划边界已于 2026-09-23 改为独立硬分叉；本记录中的 legacy facade、compat/full 入口和兼容 Markdown 仅代表历史实现状态，最终产品规划以 [P6.1 硬分叉前全量规划审计](planning-audit-2026-09-23-hard-fork.zh-CN.md) 与 RFC-6101 为准。

## 结论

- 当前规划状态以[硬分叉前全量规划审计](planning-audit-2026-09-23-hard-fork.zh-CN.md)为准：P2.1-P2.3、P3.1-P3.3、P4.1-P4.2 为 `deferred`；P4.3、P4.4、P5.2、P5.3、P6.1 为 `in-progress`；P2.4 与 P5.1 为 `superseded`。当前没有已 `accepted` 的 PRD。
- RFC 状态同样已重新归类：23 项 `deferred`、18 项 `in-progress`、RFC-4405 一项 `implemented`，以及 RFC-2401/RFC-5102/RFC-5103 三项 `superseded`。局部代码或历史验收记录不再被解释为父级 PRD/RFC 已完成；RFC-6101 的 Story A、B、C 已完成，整体仍为 `in-progress`。
- 本轮已完成的是 RFC-5303/RFC-5301/RFC-5302 的生产契约修复及其历史证据整理；这些能力仍属于硬分叉前的局部实现，最终公共边界、exporter、source contract 和删除范围以 RFC-6101 为准。

## 事实面

| 事实面 | 状态 | 证据 |
| --- | --- | --- |
| 代码 | `changed-and-verified` | `src/compatibility/`、Profile validator/exporter、public read adapters；聚焦测试与 typecheck 通过 |
| 运行态 | `verified-current` | 构建后 ESM/CJS 均可导入 `defuddle/compatibility`；离线 release drill 通过 |
| 文档 | `changed-and-verified` | 本记录、PRD/RFC/Story 索引仍保留真实依赖状态 |
| 规则 | `verified-current` | DOM boundary、module boundary、strict typecheck 通过 |
| 记忆 | `not-applicable` | 本项目没有获准写入的长期 Agent memory |
| 工作区 | `pending` | 保留本轮复核现场，提交前仍需审阅最终 diff；不自动删除生成物或 worktree |

## 已验证改动

1. `src/compatibility/` 成为 DOM-free 核心；`src/public/compatibility/` 只保留公共 re-export，`defuddle/compatibility` 纳入 exports/typesVersions。该兼容出口属于历史实现，后续由 RFC-6101 Story B/D 删除或重定义。
2. Profile validator 与 exporter validation 在品牌/导出边界前调用 compatibility gate；现有 schema issue code 保持稳定。
3. `readDocument`、Node adapter、browser adapter 只捕获输入解析失败；Defuddle 内部 invariant/dependency 错误继续抛出。
4. `compatibility:report` 先生成确定性的 current manifest；209 个 fixture 的 markdown/profile/diagnostics/fixture diff 均为 0。
5. release smoke/drill 的入口矩阵曾覆盖 `./compatibility`，`compat`/`full` legacy 出口仍保留在当前代码中，但已不再是硬分叉的目标公共 API。

## 待重基线 / out-of-scope

- `loadRulePackage()` 已接入 `src/public`、`src/node.ts` 和 `src/browser.ts`，固定执行 decode → compile → compatibility gate → link → URL index；loader 的 hostile input、ABI mismatch、unknown handler、selector 错误、依赖循环与 URL 查询均有单元/集成覆盖。该链路仍需按 RFC-6101 重新定义 source/rule contract。
- `ReadSuccess.diagnostics` 已支持 `options.diagnostics: true` 的 opt-in 投影；默认仍为空数组。默认行为的兼容性约束属于历史门禁，是否保留由 RFC-6101 Story A/C 决定。
- release tooling 的 npm pack/consumer 仍有重复实现，entrypoint matrix 已抽为共享模块；超大 legacy 函数、dead-symbol 和旧迁移材料属于 RFC-6101 Story B/D 的删除范围。
- 未执行任何分支、worktree 或临时目录清理；复核现场需保留到用户确认后再处理。
