# HTML2What PRD 历史索引

> 本目录保留历史设计、迁移过程和当时的验收证据，不是当前待办清单。当前实现、职责与完成边界只看 [现役架构](../architecture.zh-CN.md)；使用方法看 [README](../../README.md)。

历史文中的 `implemented` 表示当时完成过对应工作，不保证该框架仍被当前版本采用；`deferred`、`待迁移`、`待替换` 不授权继续实现。旧规则编译/索引、平行 source 选择等未接入生产的实现已在本轮删除。需要追溯具体变更时结合 Git 历史，不根据旧矩阵推断当前状态。

## 历史文档

- [P2.1 处理上下文与不可变输入副本](p2-1-context-clone.zh-CN.md)
- [P2.1 输入来源、克隆策略与错误码](p2-1-input-clone-notes.zh-CN.md)
- [P2.2 显式五阶段编排](p2-2-pipeline-orchestration.zh-CN.md)
- [P2.3 exporter 兼容边界](p2-3-export-boundary.zh-CN.md)
- [P2.4 新引擎接管与 legacy Defuddle 编排器退役](p2-4-engine-takeover-legacy-retirement.zh-CN.md)
- [P3.1 Document Profile schema 与 validator](p3-1-profile-schema.zh-CN.md)
- [P3.2 规范化行为表与 defined fallback](p3-2-canonicalization.zh-CN.md)
- [P3.3 诊断、来源与恢复状态](p3-3-diagnostics-provenance.zh-CN.md)
- [P4.1 统一 source document 契约](p4-1-source-contract.zh-CN.md)
- [P4.2 handler registry 与执行生命周期](p4-2-handler-registry.zh-CN.md)
- [P4.3 规则 schema、编译器与运行时索引](p4-3-rule-compiler.zh-CN.md)
- [P4.4 官方规则与 handler 家族迁移](p4-4-rule-handler-migration.zh-CN.md)
- [P5.1 兼容 Markdown exporter](p5-1-compatible-markdown.zh-CN.md)
- [P5.2 exporter 能力矩阵与更多格式](p5-2-exporter-matrix.zh-CN.md)
- [P5.3 NPM 引擎产品化](p5-3-npm-productization.zh-CN.md)
- [P6.1 独立新引擎硬分叉与兼容债务清理](p6-1-hard-fork-new-engine.zh-CN.md)
- [P7.1 Canonical 公共入口收口](p7-1-canonical-entrypoint-consolidation.zh-CN.md)
- [P8.1 Application runtime shell 退役](p8-1-application-runtime-shell-retirement.zh-CN.md)
- [P8.2 Orchestrator policy shell 退役](p8-2-orchestrator-policy-shell-retirement.zh-CN.md)
- [P8.3 Canonical stage injection 收缩](p8-3-canonical-stage-injection-shrink.zh-CN.md)
