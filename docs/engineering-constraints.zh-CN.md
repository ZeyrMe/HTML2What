# HTML2What 工程硬约束

> 状态：已确认的跨阶段约束，不是可选建议，也不表示当前 Defuddle 基线已经全部满足。
>
> 适用范围：生产源码、测试、构建脚本、官方 rules/handlers/exporters 以及所有 PRD/RFC 实现。

## 1. TypeScript 类型约束

目标配置至少包含：

```json
{
  "compilerOptions": {
    "strict": true,
    "noImplicitAny": true,
    "noUncheckedIndexedAccess": true
  }
}
```

`strict: true` 已经隐含启用 `noImplicitAny`，仍显式写出它，用来表明这是项目契约，不允许未来通过调整 strict 子选项绕过。

### 1.1 禁止 `any`

- 生产代码、测试和公共 `.d.ts` 均禁止显式与隐式 `any`。
- 外部 JSON、DOM 扩展属性、API response 和第三方库边界使用 `unknown`，经过 schema、类型守卫或解析函数后才能进入领域类型。
- 禁止用 `as any`、`as unknown as T`、宽泛 index signature 或无验证 generic 来绕过检查。
- `@ts-ignore` 禁止；`@ts-expect-error` 只允许出现在验证类型错误的负向测试中，并必须说明预期错误。
- 无法表达的第三方类型必须隔离在窄 adapter 中，通过本地补充声明或安全 parser 转换，不能把 `any` 传播到 core。

### 1.2 未检查索引

`noUncheckedIndexedAccess` 必须在 P2 开始前成为 CI 门禁。数组、Map/Record 和正则捕获的索引结果都要显式处理 `undefined`；禁止以非空断言批量消除错误。

正确的修复顺序是：

1. 收窄输入类型和不变量。
2. 使用守卫、解析器或返回 `Result`。
3. 在确实存在先验不变量时使用带断言签名的命名函数。
4. 只有编译器无法表达且有测试证明时才允许局部类型断言。

### 1.3 公共类型

- 所有公共 API 输入、结果、错误、diagnostics、Profile、handler 和 rule schema 都必须有导出类型与 runtime validator。
- 判别联合必须用 exhaustiveness check；新增 kind 不能静默落入 default。
- 类型声明不得泄漏具体 DOM 库、内部目录或宿主扩展 API。

## 2. 禁止 JavaScript 黑魔法

以下做法默认禁止：

- `eval`、`new Function`、字符串 timer 或任何远程代码执行。
- 运行时执行规则包中的 JavaScript、动态下载 handler 或基于字符串的 dynamic import。
- 修改原生/第三方 prototype、monkey patch `window`/`document`/fetch 或写入隐式全局状态。
- 用 `Proxy`、property descriptor、副作用 getter 或 import-time side effect 隐藏阶段控制流。
- 把内部状态偷偷挂到调用方 DOM 节点；阶段状态应放在 `ProcessingContext` 或 sidecar `WeakMap`。
- 依赖对象属性枚举顺序、未声明的 DOM 私有字段或具体库偶然行为。
- 以双重类型断言、非空断言链或吞掉异常代替不变量检查。

确有必要使用元编程时，必须先有独立 RFC，说明无法使用普通接口的原因、安全边界、跨环境测试和删除条件；“少写几行代码”不构成理由。

## 3. DOM 无关性

这里的“DOM 无关”包含两个层次，并不等于引擎永远不遍历文档树。

### 3.1 DOM 实现无关

- 不依赖 linkedom、JSDOM、happy-dom 或浏览器私有类的具体实现。
- 不读取全局 `window`、`document`、`Node` 构造器或宿主扩展 API；Document、transport、clock 等能力由入口/adapter 显式注入。
- DOM-facing 代码只依赖项目定义的窄 `DomAdapter`/结构接口，或经过兼容测试的标准 DOM 最小子集。
- `instanceof`、ownerWindow 私有字段和非标准方法不能成为业务正确性的必要条件。
- 同一 fixture 必须至少在 linkedom 与 JSDOM 运行；关键边界补真实浏览器 DOM 契约测试。

### 3.2 语义核心 DOM-free

以下模块不得导入或暴露 DOM 类型：

- Document Profile 类型与 validator。
- diagnostics/provenance 聚合。
- 规则 schema、编译器和静态索引。
- exporter port 及所有 exporter。
- NPM 公共结果和序列化契约。

`find/recover/filter` 必然需要树操作，但必须通过 DOM port 工作。`normalize` 是最后一道 DOM 边界：其输出一旦成为 Profile，后续流程不得再读取原始 DOM、selector、class/id 或站点信息。

## 4. CI 门禁

P2 实施开始前，CI 至少必须包含：

1. `tsc --noEmit` 且启用 `strict`、`noImplicitAny`、`noUncheckedIndexedAccess`。
2. lint 或等价 AST 检查，禁止显式 `any`、`@ts-ignore`、双重断言和生产代码中的非空断言逃生。
3. import boundary 检查，阻止 DOM-free 模块导入 DOM、source、rules 或宿主 API。
4. linkedom/JSDOM 双后端测试与关键真实浏览器契约测试。
5. 扫描远程可执行代码、prototype 修改和未批准的全局访问。

新增代码不得提高存量违规数量。清理必须通过真实类型建模完成，不能以新增 lint disable、强转或宽泛声明文件换取绿灯。

## 5. 当前基线差距

截至当前 Defuddle 基线：

- `tsconfig.json` 与 declaration 配置已经启用 `strict: true`。
- `noImplicitAny` 因 strict 隐含生效，但没有作为显式项目契约写入配置。
- `noUncheckedIndexedAccess` 尚未启用，直接启用会暴露大量数组/索引未检查问题。
- 源码和测试仍存在显式 `any`、双重断言及具体 DOM 实现兼容写法。
- ESLint 尚未配置 TypeScript 类型规则，不能阻止显式 `any`。

这些是 P0 清理项，不是放宽目标架构约束的理由。迁移完成前，文档必须始终区分“目标硬约束”和“当前基线状态”。

