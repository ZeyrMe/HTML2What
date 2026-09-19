# RFC-5201 Stories：Exporter capability matrix

父 RFC：[RFC-5201](../rfc/rfc-5201-exporter-capability-matrix.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：无显式格式能力表，Markdown 分支隐含支持。目标边界：`src/exporters/capabilities/`，与 behavior registry 静态关联。

## Story A：定义 capability descriptor

交付：定义 exact/approximate/unsupported、feature granularity、fallback、loss details 与 fixture refs。

测试：新增 `tests/unit/exporter-capability-schema.test.ts`，覆盖非法级别、缺 fallback 和 unknown behavior。

验收：descriptor 纯数据。

## Story B：录入所有内置格式矩阵

交付：为 legacy/CommonMark/GFM/Obsidian/HTML/plain 对每个 behavior 建占位或正式条目。

测试：新增 `tests/unit/exporter-capability-coverage.test.ts`，断言 behavior x exporter 矩阵无空格、fixture 存在。

验收：unsupported 也必须定义可读 fallback。

## Story C：生成文档与运行 summary

交付：从同一数据生成支持矩阵文档；export result 汇总实际触发的 loss。

测试：新增 `tests/unit/exporter-capability-report.test.ts`，覆盖文档稳定和运行 summary 与节点一致。

验收：手写文档不能覆盖代码来源。

