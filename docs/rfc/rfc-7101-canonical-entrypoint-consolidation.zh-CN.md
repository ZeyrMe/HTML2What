# RFC-7101：Canonical 公共入口收口

状态：`accepted`  | 父 PRD：[P7.1](../prd/p7-1-canonical-entrypoint-consolidation.zh-CN.md)

## 决策

`src/api/` 是唯一公共实现目录，提供 `read`、`exportDocument`、contract types 和结构化错误。它是中性的实现名称，不表达迁移阶段。`src/node.ts`、`src/browser.ts` 和 `src/cli.ts` 只能依赖 `src/api` 及其必要 host adapter；root 与 `./node` 复用 Node 入口，`./browser` 复用 browser 入口。

删除以下对象：

- `src/hard-fork/*`；
- `src/hardfork.ts`；
- `./hardfork` package export；
- `src/public/*` 重复实现；
- 只验证上述迁移目录的公共 contract 测试。

保留行为：

- `read(input, options)` 和 `exportDocument(profile, request)` 的输入、输出和错误 union 不变；
- 新 Profile schema、五种 exporter、golden manifest 不变；
- 普通 release rollback drill 保留。

## 依赖规则

`api -> application -> core/stages/profile/exporters`；api 不反向依赖 host entry，profile/exporter 不依赖 api。测试优先从最终 entry 或真正拥有该 contract 的模块导入。

## 验收

- 静态检查确认不存在迁移目录和 `./hardfork` exports；
- package smoke 确认 root/browser/node 可加载且导出集合一致；
- Node 与 JSDOM contract 回归通过；
- typecheck、lint、build、release check、bundle size 和 `git diff --check` 通过。
