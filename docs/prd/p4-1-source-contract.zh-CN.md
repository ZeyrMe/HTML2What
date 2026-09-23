# P4.1 统一 source document 契约

状态：`deferred`  | 依赖：P2.2、P3.1  | 类型：新 SourceDocument 契约重基线

子 RFC：[RFC-4101](../rfc/rfc-4101-source-document-contract.zh-CN.md)、[RFC-4102](../rfc/rfc-4102-source-adapter-selection.zh-CN.md)、[RFC-4103](../rfc/rfc-4103-source-security-test-harness.zh-CN.md)

## 目标

让普通 DOM、站点 extractor 和平台 API 都产出同一种 source document，再进入 `recover -> filter -> normalize`。来源不同只影响证据和诊断，不得产生三套后续管线。

## 契约

```ts
interface SourceAdapter {
  id: string
  canHandle(input: SourceProbe): Promise<SourceMatch>
  load(input: SourceInput): Promise<SourceDocument | SourceFailure>
}
interface SourceDocument {
  document: DomDocument
  source: SourceInfo
  completeness: 'complete' | 'partial' | 'unknown'
  provenance: Provenance[]
}
```

`DomDocument` 是最小 DOM port，不是某个 DOM 库的 concrete type。adapter 负责把宿主 Document/API 数据转换到这一所有权边界。

## 行为要求

- adapter 声明 URL/DOM 指纹、所需 origin、登录态和权限假设。
- API 可用且完整时优先；未授权、网络失败或数据不完整时回退 DOM。
- adapter 不能直接返回 Markdown 或绕过 Profile validator。
- 任何 API 数据注入 DOM 前都必须经过安全解析和来源标记。
- 选择 adapter 的过程可观察，失败原因进入 diagnostics。

## 验收标准

1. 至少一个 DOM、一个 extractor、一个 API mock 走同一后续阶段函数。
2. API mock 失败时自动得到与纯 DOM 相同的 fallback 结果。
3. adapter 测试不依赖真实站点、cookie 或外网。
4. 引擎核心不导入浏览器扩展权限 API。
