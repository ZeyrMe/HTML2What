# RFC-4302：规则编译、引用与冲突校验

状态：`in-progress`  | 父 PRD：[P4.3](../prd/p4-3-rule-compiler.zh-CN.md)  | 依赖：RFC-4301、RFC-4202

Story 拆分：[A/B/C 与测试计划](../stories/stories-4302-rule-compiler-validation.zh-CN.md)

## 决策摘要

规则编译器是声明式数据进入运行时的唯一信任边界。它解析 schema、验证 selector/handler/版本/参数，并对重复、不可达和已知冲突给出确定性错误。

## 提案

- 编译输入先 canonicalize，再计算内容 hash。
- selector 使用解析器验证，不用字符串正则近似判断。
- handler reference 对 registry manifest 静态链接。
- 冲突分 fatal、warning 和 intentional override；后者需要显式声明目标。
- 编译产物不包含原始无关字段，带 compiler 与 engine ABI 版本。

## 备选方案

- 运行时边匹配边验证：拒绝，错误晚且性能不稳定。
- 所有冲突按最后一条覆盖：拒绝，不可解释。

## 验收

- 悬空 handler、非法 selector、参数错误、重复 ID、循环排除和版本不兼容失败。
- 相同输入产生字节稳定产物。
- compiler 可在 Node/CI 独立运行，不需要浏览器 DOM。

## 开放问题

- DOM selector 的完整合法性是否需要最小 parser 依赖，还是借助现有 selector engine。
