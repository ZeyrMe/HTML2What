# P4.2 handler registry 与执行生命周期

状态：`deferred`  | 依赖：P3.1、P3.3  | 类型：新 handler ABI 重基线

子 RFC：[RFC-4201](../rfc/rfc-4201-handler-abi.zh-CN.md)、[RFC-4202](../rfc/rfc-4202-handler-registry-validation.zh-CN.md)、[RFC-4203](../rfc/rfc-4203-handler-scheduling-idempotency.zh-CN.md)

## 目标

定义规范化 handler 的稳定 ABI、注册表和生命周期，使数学、代码、图片、脚注、callout 等处理代码与声明式 selector 规则分离但可靠绑定。

## handler 契约

```ts
interface HandlerDefinition {
  id: string
  version: string
  stage: 'recover' | 'normalize'
  applies(node: DomElement, context: HandlerContext): boolean
  run(node: DomElement, context: HandlerContext): HandlerResult
  dependencies?: string[]
}
```

`DomElement` 只暴露 handler 所需的窄操作，并由 `HandlerContext` 提供 DOM adapter；handler 不读取全局构造器或具体实现的私有字段。

handler 必须声明幂等性、输入证据、输出字段、失败诊断和版本兼容范围。registry 在构建期检查重复 ID、循环依赖和未知依赖。

## 调度规则

按阶段、显式依赖和特异性排序；只有完全平局时才使用注册顺序。handler 必须防重入，运行时不得执行远程代码。保护标记只在内部有效，进入 Profile 前清理。

## 交付物与验收

- registry、生命周期事件和 handler ABI 文档。
- in-memory registry 测试及依赖排序测试。
- 每个 handler 的幂等、失败和重复执行测试。
- 未注册 handler、版本不兼容和循环依赖在构建期失败。
