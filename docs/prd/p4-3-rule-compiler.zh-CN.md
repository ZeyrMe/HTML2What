# P4.3 规则 schema、编译器与运行时索引

状态：`deferred`  | 依赖：P4.2（当前 deferred）  | 类型：规则基础设施

子 RFC：[RFC-4301](../rfc/rfc-4301-rule-schema-packaging.zh-CN.md)、[RFC-4302](../rfc/rfc-4302-rule-compiler-validation.zh-CN.md)、[RFC-4303](../rfc/rfc-4303-runtime-rule-index.zh-CN.md)

> 2026-09-24 状态说明：规则 compiler/index 的实现和局部测试保留，但旧 handler ABI 依赖链尚未按 RFC-6201 的硬分叉 Source/Profile contract 重验收。本 PRD 暂停父级验收，不阻塞当前四大核心契约收口。

## 目标

把 URL/DOM 匹配、selector、参数和 handler 引用变成可校验的声明式规则，并在构建期编译为运行时索引。规则是数据；复杂变换仍由已发布 handler 执行。

## 规则模型

```ts
interface RuleDefinition {
  id: string
  match: { url?: UrlMatch; dom?: DomMatch }
  selectors?: SelectorSet
  handler?: { id: string; version: string; params?: unknown }
  priority?: number
  excludes?: string[]
}
```

## 编译检查

- schema、selector 语法、handler 引用和版本范围。
- 同一规则包中的重复 ID、不可达规则和冲突排除。
- 规则特异性、显式依赖和优先级可解释。
- 外部规则只能引用引擎内已有 handler，不能携带脚本或动态 import。

## 验收标准

1. 编译产物能按 URL 和 DOM 特征快速缩小候选集。
2. 悬空 handler、非法 selector、冲突规则在构建期失败。
3. 同一规则编译结果稳定可缓存，并含引擎兼容版本。
4. 运行时不会把远程字符串当作可执行代码。
