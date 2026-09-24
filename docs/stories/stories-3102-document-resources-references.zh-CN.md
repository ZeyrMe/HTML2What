# RFC-3102 Stories：Metadata、resources 与引用

父 RFC：[RFC-3102](../rfc/rfc-3102-document-resources-references.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`src/types.ts` metadata、`src/metadata.ts`、image dedup、`src/stages/normalize/footnotes.ts`。目标边界：`src/profile/document.ts` 与 `resources.ts`，DOM-free。

## Story A：定义 DocumentProfile 与 metadata claims

交付：定义顶层 schema、强类型常用 metadata claim、来源/置信度和缺失语义；提供稳定序列化顺序。

测试：新增 `tests/unit/document-profile.test.ts`，覆盖空/缺失值、多来源 claim 和 JSON round-trip。

验收：不复制现有 `DefuddleResponse` 的任意字典类型。

## Story B：实现 Resource registry

交付：定义 image/media resource、规范 URL 与 `ResourceId`；实现纯 registry builder 和确定性去重。

测试：新增 `tests/unit/resource-registry.test.ts`，覆盖同 URL、相对/规范 URL、alt 差异、非法 scheme 和稳定 ID。

验收：不下载资源，不依赖 DOM。

## Story C：实现脚注与跨节点引用索引

交付：定义 footnote definition/reference 与通用 reference index，检测重复和悬空 ID。

测试：新增 `tests/unit/profile-references.test.ts`，覆盖一对多引用、重复定义、悬空引用、稳定顺序。

验收：引用只用 Profile ID，不复用原始 DOM id。
