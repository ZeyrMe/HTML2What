# 架构与交付状态收尾审计（2026-09-23，历史快照）

> 历史快照：仅记录文件日期当时的状态，不能作为当前实现或下一步工作入口。当前状态见 [现役架构](architecture.zh-CN.md)。

> 本文件保留 2026-09-23 的历史收尾记录，不代表当前代码或规划状态。当前唯一现役快照是 [2026-09-26 边界与契约审计](planning-audit-2026-09-26-boundary-closeout.zh-CN.md)；2026-09-24 文件同样仅作历史参考。

本记录曾作为 2026-09-23 的代码、运行态和 PRD/RFC/Story 收尾快照。它保留当日证据，不把局部实现或测试通过扩大解释为阶段完成；当前状态以 2026-09-26 现役审计为准。

> 规划边界已于 2026-09-23 改为独立硬分叉；本记录中的 legacy facade、compat/full 入口和兼容 Markdown 仅代表历史实现状态，最终产品规划以 [P6.1 硬分叉前全量规划审计](planning-audit-2026-09-23-hard-fork.zh-CN.md) 与 RFC-6101 为准。

## 结论

- 当前规划状态以[硬分叉前全量规划审计](planning-audit-2026-09-23-hard-fork.zh-CN.md)为准：P2.1-P2.3、P3.1-P3.3、P4.1-P4.2 为 `deferred`；P4.3、P4.4、P5.2、P5.3 为 `in-progress`；P2.4 与 P5.1 为 `superseded`；P6.1 已 `implemented`。
- RFC 状态同样已重新归类：23 项 `deferred`、15 项 `in-progress`、RFC-4405/RFC-5304/RFC-6101 三项 `implemented`，以及 RFC-2401/RFC-4401/RFC-4406/RFC-5102/RFC-5103/RFC-5303 五项 `superseded`。局部代码或历史验收记录不再被解释为父级 PRD/RFC 已完成；RFC-6101 的 Story A-D 已完成。
- 未完成的历史 PRD/RFC/Story 要么缺父级验收/生产接线，要么依赖已废弃的兼容目标；它们不再阻塞硬分叉交付，但也不能被误标为 implemented。

## 事实面

| 事实面 | 状态 | 证据 |
| --- | --- | --- |
| 代码 | `changed-and-verified` | compatibility gate、migration harness、legacy platform adapter 已删除；Profile validator/exporter、public read adapters、extractor/source adapters 通过全量回归 |
| 运行态 | `verified-current` | 构建后 ESM/CJS 仅导出 `defuddle`、`browser`、`node`、`hardfork`；离线 release drill 通过 |
| 文档 | `changed-and-verified` | 本记录、PRD/RFC/Story 索引仍保留真实依赖状态 |
| 规则 | `verified-current` | DOM boundary、module boundary、strict typecheck 通过 |
| 记忆 | `not-applicable` | 本项目没有获准写入的长期 Agent memory |
| 工作区 | `pending` | 保留本轮复核现场，提交前仍需审阅最终 diff；不自动删除生成物或 worktree |

## 已验证改动

1. `src/compatibility/`、`src/public/compatibility/` 与 `defuddle/compatibility` exports 已按 RFC-6101 Story D 删除；新 validator 只执行当前 schema/source/rule contract 校验。
2. Profile validator 与 exporter validation 保留结构、安全和能力校验，不再调用旧 compatibility gate。
3. `readDocument`、Node adapter、browser adapter 只捕获输入解析失败；Defuddle 内部 invariant/dependency 错误继续抛出。
4. 旧 compatibility report、209 fixture compatibility baseline 和 migration diff 已退出生产与 release pipeline；新 golden/contract tests 是唯一验收基线。
5. release smoke/drill 的入口矩阵仅覆盖 `.`、`./browser`、`./node`、`./hardfork`；`compat`/`full` legacy 出口已删除。

## 待重基线 / out-of-scope

- `loadRulePackage()` 已接入 `src/public`、`src/node.ts` 和 `src/browser.ts`，固定执行 decode → compile → link → URL index；loader 的 hostile input、unknown handler、selector 错误、依赖循环与 URL 查询均有单元/集成覆盖。旧 ABI compatibility gate 已删除，当前规则包只接受新 contract。
- `ReadSuccess.diagnostics` 已支持 `options.diagnostics: true` 的 opt-in 投影；默认仍为空数组。默认行为的兼容性约束属于历史门禁，是否保留由 RFC-6101 Story A/C 决定。
- release tooling 的 npm pack/consumer 仍有重复实现，entrypoint matrix 已抽为共享模块；旧迁移材料已在 RFC-6101 Story D 删除，后续只做普通 refactor。
- 未执行任何分支、worktree 或临时目录清理；复核现场需保留到用户确认后再处理。
