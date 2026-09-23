# P3.2 规范化行为表与 defined fallback

状态：`deferred`  | 依赖：P3.1  | 类型：新 Profile 契约重基线

子 RFC：[RFC-3201](../rfc/rfc-3201-profile-behavior-registry.zh-CN.md)、[RFC-3202](../rfc/rfc-3202-canonicalizer.zh-CN.md)、[RFC-3203](../rfc/rfc-3203-defined-fallback-sanitization.zh-CN.md)

## 目标

把“HTML 结构如何变成 Profile 行为”写成可审查的行为表，并实现统一 canonicalizer。每种行为都要明确来源、允许字段、HTML/AST 投影、各 exporter 的降级方式和测试样本。

## 行为表字段

```text
行为 | 输入证据 | Profile kind | HTML 投影 | AST 投影 | 允许属性 | fallback | 测试
```

首批行为至少包括 heading、paragraph、blockquote、list、code、math、footnote、table、image、link、callout、thematic break 和 unknown block/inline。

## 规范化原则

- 先读取稳定语义，再删除无关 DOM 指纹。
- class/id/data 属性只在能映射到 Profile 字段时迁移。
- 同一语义的不同来源（例如 Prism 与 highlight.js）生成同一 kind。
- 无法确定时保留内容并降级，不伪造高置信度结构。
- canonicalizer 不再重新寻找正文，也不读取站点专属导出规则。

## 交付物

- 行为表文档和变更流程。
- canonicalizer 与行为级单元测试。
- 每种行为至少一组 exact、reconstructed 或 fallback fixture。
- HTML/AST 投影的最小参考实现。

## 验收标准

1. 新增 Profile 行为必须同时修改行为表、schema、validator、exporter 测试和 fixture。
2. 209 个基线页面的行为映射可追溯到行为表行。
3. 任意未知元素都走稳定 fallback，不能因 exporter 不认识而丢正文。
4. class/id 清理后，代码语言、callout、脚注等语义仍可被 exporter 使用。
