# P3.1 Document Profile schema 与 validator

状态：`deferred`  | 依赖：P2.2  | 类型：新 Profile 契约重基线

子 RFC：[RFC-3101](../rfc/rfc-3101-profile-node-algebra.zh-CN.md)、[RFC-3102](../rfc/rfc-3102-document-resources-references.zh-CN.md)、[RFC-3103](../rfc/rfc-3103-profile-validator-versioning.zh-CN.md)

## 目标

定义一个有限、可验证、与输出格式无关的 Document Profile，作为网页理解与导出的稳定边界。Profile 必须能表达当前 corpus 中已有的标题、段落、列表、代码、数学、脚注、表格、图片、链接和 callout 语义。

## 非目标

- 不追求一次覆盖所有 HTML 或完整 mdast。
- 不在本 PRD 解决站点规则来源和 handler 注册（P4）。
- 不要求立刻删除旧 HTML 中间表示；允许双写和适配。

## 初始模型

```ts
interface DocumentProfile {
  metadata: DocumentMetadata
  content: ProfileNode
  resources: Resource[]
  diagnostics: Diagnostic[]
  provenance: Provenance[]
}
```

`ProfileNode` 使用显式 kind 和受限属性；未知块级节点必须进入定义好的 `unknown` 或 `raw` 降级，而不能携带任意 DOM 属性穿透边界。

## 验证规则

- 节点 kind、子节点位置和必需字段有 schema 约束。
- URL、语言标识、数学源、脚注引用和资源 ID 经过格式验证。
- 事件属性、危险 URL、任意 style/class/id 不得出现在 Profile 公共字段中。
- 悬空资源、重复 ID、悬空 handler provenance 和非法嵌套都必须失败。

## 交付物

- Profile 类型与 runtime validator。
- HTML 过渡表示到 Profile 的 mapper。
- 代表性 fixture 的 Profile golden。
- validator 错误码、路径格式和测试辅助工具。

## 验收标准

1. 全部代表性 fixture 可生成合法 Profile。
2. 人工构造的非法节点在测试中被拒绝，错误指向具体路径。
3. validator 不需要浏览器、网络或 exporter。
4. Profile 序列化稳定，同一输入在 linkedom/JSDOM 下除已声明差异外一致。
5. 现有 Markdown 输出仍由兼容 exporter 产生，不能绕过 Profile 静默恢复旧逻辑。
