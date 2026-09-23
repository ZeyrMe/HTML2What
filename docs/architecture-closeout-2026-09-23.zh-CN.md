# 架构与交付状态收尾审计（2026-09-23）

本记录是当前代码、运行态和 PRD/RFC/Story 状态的唯一收尾快照。它不把局部实现或测试通过扩大解释为阶段完成。

## 结论

- P2.1-P4.4 的 PRD 仍是 `planned`，对应 RFC 仍以 `proposed` 为主；依赖链没有被本轮改写。
- P5 的代码目前是可消费的产品化桥接层，不代表 P2-P4 目标架构已经完成。P5 的 `implemented` 标记仍需在前置 PRD 验收后重新确认。
- 本轮已完成的是 RFC-5303/RFC-5301/RFC-5302 的生产契约修复：兼容门禁进入 Profile 验证路径、compatibility 正式出口、公共 read 错误边界收窄，以及兼容报告的 current manifest 生成链。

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

1. `src/compatibility/` 成为 DOM-free 核心；`src/public/compatibility/` 只保留公共 re-export，`defuddle/compatibility` 纳入 exports/typesVersions。
2. Profile validator 与 exporter validation 在品牌/导出边界前调用 compatibility gate；现有 schema issue code 保持稳定。
3. `readDocument`、Node adapter、browser adapter 只捕获输入解析失败；Defuddle 内部 invariant/dependency 错误继续抛出。
4. `compatibility:report` 先生成确定性的 current manifest；209 个 fixture 的 markdown/profile/diagnostics/fixture diff 均为 0。
5. release smoke/drill 的入口矩阵覆盖 `./compatibility`，`compat`/`full` legacy 出口保留。

## 明确 pending / out-of-scope

- 规则 parser/compiler/runtime 尚未拥有真实外部 rule-package ABI 加载路径；当前 ABI 常量和 compiler 输出已纳入报告，但 runtime gate 仍 pending。
- `ReadSuccess.diagnostics` 仍是空数组投影；需要后续 Story 决定 opt-in diagnostics 或降级公共承诺。
- release tooling 的 npm pack/consumer/entrypoint 重复实现、超大 legacy 函数和 dead-symbol 报告属于后续重构，不在本轮契约修复中扩大范围。
- 未执行任何分支、worktree 或临时目录清理；复核现场需保留到用户确认后再处理。
