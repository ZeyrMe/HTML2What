# RFC-3303 Stories：恢复质量、聚合与隐私预算

父 RFC：[RFC-3303](../rfc/rfc-3303-recovery-quality-privacy.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：无统一 recovery status；debug text 可携带页面片段。目标边界：`src/diagnostics/quality.ts` 与 `privacy.ts`。

## Story A：定义恢复状态语义

交付：定义 exact/reconstructed/failed 与 absence，提供构造器并禁止模糊 number confidence 复用。

测试：新增 `tests/unit/recovery-status.test.ts`，覆盖合法状态、未尝试与 failed diagnostic 关联。

验收：状态模块纯数据、DOM-free。

## Story B：实现按行为/handler/stage 聚合

交付：从 provenance/diagnostics 计算分组计数和关键失败列表，不产生单一误导分数。

测试：新增 `tests/unit/quality-summary.test.ts`，覆盖重算一致性、稳定顺序和关键 math failure 不被平均掩盖。

验收：聚合可由原始条目确定性重建。

## Story C：实施隐私与体积预算

交付：清除 URL credentials/token/cookie，限制文本长度、条目数与 details 深度；超限产生 truncation diagnostic。

测试：新增 `tests/contract/diagnostic-privacy.test.ts`，注入凭据、长正文和大量事件，断言脱敏与截断。

验收：默认 API 结果不包含页面全文或认证数据。

