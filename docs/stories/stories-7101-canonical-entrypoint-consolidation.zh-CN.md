# RFC-7101 Stories：Canonical 公共入口收口

## Story A：合并公共实现

将唯一实现从迁移命名空间移动到 `src/api/`，保持导出符号和运行时行为不变；删除 `src/public` 重复实现。验收：api contract、typecheck、Node/JSDOM 定向回归。

## Story B：删除迁移入口

删除 `src/hardfork.ts` 与 `./hardfork` package export；root/browser/node/CLI 统一指向 `src/api`。验收：package exports、入口 smoke、静态迁移 token 检查。

## Story C：测试与文档收口

把测试从迁移目录改为最终入口或真实 contract owner，更新架构/README/索引中的入口说明，不修改 golden 期望值。验收：Node/JSDOM 全量、build、release check、bundle size、git diff check。

## 共同约束

- 不改变提取和 exporter 行为；
- 不处理 `ExtractionSession` 内部迁移；
- 每个 Story 独立验证后提交 Conventional Commit：`英文类型(英文作用域): 中文句子`。
