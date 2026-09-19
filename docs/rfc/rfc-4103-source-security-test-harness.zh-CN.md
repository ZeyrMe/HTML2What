# RFC-4103：Source 安全边界与离线测试 harness

状态：`proposed`  | 父 PRD：[P4.1](../prd/p4-1-source-contract.zh-CN.md)  | 依赖：RFC-4102、RFC-3301

Story 拆分：[A/B/C 与测试计划](../stories/stories-4103-source-security-test-harness.zh-CN.md)

## 决策摘要

所有远程/API source 视为不可信输入，通过相同解析和 URL 安全边界；adapter 契约测试使用本地 mock transport，不访问真实网络、cookie 或 DNS。

## 提案

- fetch/transport 是宿主注入的 port，core 不读取全局 cookie 或权限。
- 响应限制 content type、body size、redirect 次数和解析时限。
- API HTML/JSON 字段进入 DOM 前执行 schema 与 URL 校验，不执行 script。
- 测试 harness 提供成功、超时、重定向、未授权、不完整和恶意 payload 场景。
- 日志和 diagnostics 清除 token、cookie、URL credentials。

## 备选方案

- adapter 自行调用 global fetch：拒绝，无法隔离权限和测试。
- fixture 依赖真实站点 API：拒绝，不确定且可能泄漏凭据。

## 验收

- CI 在断网环境运行全部 adapter 契约测试。
- 恶意 HTML/JSON 不产生脚本执行或危险 Profile URL。
- transport 未提供时返回能力缺失并回退 DOM。

## 开放问题

- 是否在核心提供默认 fetch adapter；首版倾向由 Node/browser 入口分别提供。
