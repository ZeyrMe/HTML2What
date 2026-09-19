# RFC-3201 Stories：Profile 行为 registry

父 RFC：[RFC-3201](../rfc/rfc-3201-profile-behavior-registry.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`standardize.ts` 规则、`elements/*`、Markdown 特殊分支。目标边界：`src/profile/behaviors/`，作为 schema/handler/exporter 的共同目录。

## Story A：定义 behavior descriptor schema

交付：定义 stable ID、Profile kind、输入证据、允许字段、fallback 和 fixture 引用；录入 text/paragraph/heading 最小条目。

测试：新增 `tests/unit/behavior-registry.test.ts`，覆盖重复 ID、未知 kind、缺 fallback 和稳定排序。

验收：registry 是纯数据，不导入 handler 实现。

## Story B：录入首版全部行为并生成文档

交付：为初始 Profile kind 建 descriptor，生成行为矩阵 Markdown；生成器输出稳定可 diff。

测试：新增 `tests/unit/behavior-coverage.test.ts`，断言每个 Profile kind 恰有条目和至少一个 fixture 引用。

验收：当前 corpus 的关键结构可追溯到 behavior ID。

## Story C：建立跨模块完整性门禁

交付：新增 CI 检查，要求新 behavior 同时有 validator、canonicalizer、capability placeholder 和测试。

测试：为检查脚本增加缺 validator/fixture/exporter mapping 的失败样本及完整样本。

验收：新增 kind 无法只改 TypeScript union 后通过构建。

