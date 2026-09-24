# P5.2 exporter 能力矩阵与更多格式

状态：`deferred`  | 依赖：RFC-6201 exporter contract（旧 P5.1 已 superseded）  | 类型：新 exporter 能力扩展

子 RFC：[RFC-5201](../rfc/rfc-5201-exporter-capability-matrix.zh-CN.md)、[RFC-5202](../rfc/rfc-5202-commonmark-gfm-exporters.zh-CN.md)、[RFC-5203](../rfc/rfc-5203-obsidian-exporter.zh-CN.md)、[RFC-5204](../rfc/rfc-5204-html-plain-exporters.zh-CN.md)

## 目标

在兼容 Markdown 之外建立独立的 CommonMark、GFM、Obsidian、HTML 和 Plain Text exporter，并用能力矩阵公开每种格式的支持和降级策略。

## 能力矩阵

每一行 Profile 行为都要列出：支持级别（exact/approximate/unsupported）、输出投影、信息损失、fallback、测试样本。重点覆盖 table 的 `colspan/rowspan`、callout、数学、脚注、资源和嵌套列表。

## 约束

- exporter 之间共享 Profile 读取工具，不共享隐含的站点判断。
- 方言差异放在 exporter 配置和实现中，不放回规则层。
- CommonMark 使用规范语料；GFM/Obsidian 使用各自语法和项目 fixture。
- HTML exporter 也必须经过安全序列化，不能把任意原始属性重新放出。

## 验收标准

1. 五类 exporter 各有独立测试矩阵和稳定 API。
2. 每个 Profile 行为都显示支持级别和降级路径。
3. 不支持结构仍保留可读文本，并产生可查询诊断。
4. 增加 exporter 不会增加 core 对具体输出格式的反向依赖。

## 状态说明（2026-09-24）

现有 exporter、能力矩阵和专项测试保留，但旧 P5.1 兼容依赖已 superseded。当前验收以 RFC-6201 Story A/C 的 validated Profile、capability/degradation 和新 golden 为准；在该 RFC 完成前，本 PRD 不作为独立执行线。
