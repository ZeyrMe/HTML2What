# RFC-4202 Stories：Handler registry 与依赖校验

父 RFC：[RFC-4202](../rfc/rfc-4202-handler-registry-validation.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`ELEMENT_STANDARDIZATION_RULES`、math core/full 入口、静态 imports。目标边界：`src/handlers/registry/`，构建时冻结。

## Story A：实现不可变 registry builder

交付：注册 handler、检测重复 stable ID，产出只读 lookup 与确定顺序。

测试：新增 `tests/unit/handler-registry.test.ts`，覆盖重复、缺字段、冻结后注册和顺序稳定。

验收：production 无动态注册 API。

## Story B：加入版本与依赖图验证

交付：解析 handler compatibility、未知依赖和循环，产出拓扑序或 typed build failure。

测试：新增 `tests/unit/handler-dependency-graph.test.ts`，覆盖链、菱形、循环、版本不兼容和稳定错误。

验收：不以导入顺序作为依赖。

## Story C：生成 registry manifest

交付：构建稳定 JSON manifest/hash，供规则编译器链接；官方 registry 在 bundle 构建时固化。

测试：新增 `tests/unit/handler-manifest.test.ts`，覆盖序列化稳定、hash 变化和无函数泄漏。

验收：manifest 可独立读取但不能加载代码。

