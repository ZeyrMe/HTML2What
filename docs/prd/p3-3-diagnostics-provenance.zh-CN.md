# P3.3 诊断、来源与恢复状态

状态：`deferred`  | 依赖：P3.1  | 类型：新诊断契约重基线

子 RFC：[RFC-3301](../rfc/rfc-3301-diagnostic-taxonomy.zh-CN.md)、[RFC-3302](../rfc/rfc-3302-provenance-model.zh-CN.md)、[RFC-3303](../rfc/rfc-3303-recovery-quality-privacy.zh-CN.md)

## 目标

让引擎能解释“内容从哪里来、经过什么处理、哪里不确定”。统一 `Diagnostic`、`Provenance` 和 `exact | reconstructed | failed` 状态，支持调试、质量统计和未来用户界面提示。

## 数据模型

```ts
type RecoveryStatus = 'exact' | 'reconstructed' | 'failed'
interface Provenance {
  source: 'dom' | 'api' | 'extractor' | 'rule' | 'fallback'
  selector?: string
  ruleId?: string
  handlerId?: string
  stage: 'find' | 'recover' | 'filter' | 'normalize' | 'export'
  status: RecoveryStatus
}
interface Diagnostic {
  code: string
  severity: 'info' | 'warning' | 'error'
  stage: string
  message: string
  nodePath?: string
  details?: Record<string, unknown>
}
```

## 行为要求

- exact 表示可直接读取且无语义改写；reconstructed 表示通过可靠证据恢复；failed 表示尝试过但未能恢复。
- 失败诊断不得包含完整页面敏感内容；摘要需截断并可关闭。
- 同一节点多次处理必须可追踪且防止诊断无限重复。
- warning 不等于失败；是否影响出口由 exporter capability 决定。

## 交付物与验收

- 诊断/来源类型、聚合器和序列化格式。
- 数学、懒加载图片、脚注、代码语言各一组 exact/reconstructed/failed fixture。
- 能按阶段、handler、rule 和状态统计结果。
- Profile validator 能拒绝缺少必要 provenance 的节点。
