# RFC-5103 Stories：Markdown 兼容门禁

父 RFC：[RFC-5103](../rfc/rfc-5103-markdown-compatibility-freeze.zh-CN.md)  | 顺序：A -> B -> C

当前锚点：`tests/fixtures.test.ts` 会消费 expected；缺失 baseline 行为需收紧。目标边界：`tests/harness/compatibility/` 与 CI scripts。

## Story A：建立只读 baseline manifest

### 状态：已实现（执行 Agent 自测通过，单测待补）

**实现**：`scripts/compatibility/baseline-manifest.mjs`（DOM-free、依赖-free，仅用 `node:` 内置模块）。只读扫描 `tests/fixtures/*.html` 与 `tests/expected/**`，生成确定性 manifest：

- 每 fixture 记录 `fixture.path/sha256`、`expectedMarkdown.path/sha256`；可选 `profileArtifacts[]`（`tests/expected/intermediate/*.html|*.profile.json`，及 expected 根目录下同名 `.html`/`.profile.json` 过渡 golden）；`diagnosticsArtifact` 当前明确为 `null`（RFC-5103 尚无持久化诊断 artifact）。
- 固定 UTF-8 SHA-256，条目按 fixture 相对路径稳定排序，顶层含 `schemaVersion: 1` 与 `counts`；同棵树两次运行字节一致。
- 严格拒绝：fixture 缺 expected `.md`、expected `.md` 无 fixture、expected 目录出现未知扩展名文件、可选 artifact（含 expected 根目录 `.html`/`.profile.json` 与 intermediate 目录）无对应 fixture（orphan）、manifest 中的未知字段/缺失字段/非 64 位小写 hex hash/绝对路径/含 `..` 路径/重复 fixture 条目/语义字段不符（story、目录常量、counts 与条目求和不一致、条目未按 fixture 路径严格有序）。
- 同一 fixture 的多个可选 artifact 以多值桶保留并稳定排序，不互相覆盖。
- 输出只含相对路径、hash、计数；不含绝对路径、时间戳、环境信息或 fixture 正文。

**命令**：

```bash
node scripts/compatibility/baseline-manifest.mjs                        # 打印 manifest JSON（默认，只读）
node scripts/compatibility/baseline-manifest.mjs --generate             # 同上，显式
node scripts/compatibility/baseline-manifest.mjs --check <manifest>   # 只读校验，不写任何文件
node scripts/compatibility/baseline-manifest.mjs --write docs/generated/release/markdown-baseline-manifest.json
```

- 所有错误路径 fail-closed（退出码 1）；`--write` 拒绝写入 `tests/expected`、绝对路径及越出仓库的路径，且逐级检查路径组件：任何现存 symlink 组件（含父目录、目标本身）均拒绝，防止经符号链接写入 golden 或仓库外；`--check` 纯只读。
- 仓库内 baseline：`docs/generated/release/markdown-baseline-manifest.json`（仅由上面的显式 `--write` 命令更新）。
- 未修改 `package.json`、现有 release 脚本与 `tests/**`；`npm test` 路径不会生成或更新任何 golden。

**边界与备注**：

- 本 Story 文档中提及的 `tests/unit/baseline-manifest.test.ts` 由后续补充（本次执行约束禁止修改 `tests/**`）；脚本自身已按上述矩阵自测，见下。
- expected 根目录下的 `*.html` 过渡 golden（如 `footnotes--numeric-anchor-id.html`）被计入对应 fixture 的 `profileArtifacts`，以避免把现存合法文件误判为越界。

**执行 Agent 自测**（全部在临时副本树上验证，未触碰仓库 `tests/**`）：

| 场景 | 结果 |
| --- | --- |
| `--generate` 两次运行字节一致 | 通过 |
| `--write` 后 `--check` 匹配（209 fixtures / 209 expected / 6 artifacts） | 通过 |
| `--check` 不写任何文件 | 通过（0 个文件变更） |
| 缺 expected / 多余 expected / 未知扩展名 | exit 1，错误信息准确 |
| hash 被篡改（有效 hex） | exit 1 | 通过 |
| 未知字段 / 非法 hash / 重复 fixture / manifest 内绝对路径 | exit 1 | 通过 |
| `--write tests/expected/...`、`--write /abs`、`--write ../out`、未知参数 | exit 1 | 通过 |
| 同 fixture 双 artifact（root `.html` + `.profile.json`）均保留且排序 | 通过（复查修正） |
| orphan 可选 artifact（root `.html`/`.profile.json`） | exit 1（复查修正） |
| `--write` 目标/父目录为指向 golden 或仓库外的 symlink | exit 1，未产生任何写入（复查修正） |
| 语义校验：story/目录常量/counts 求和/条目排序不符 | exit 1（复查修正） |

交付：记录 fixture/expected/profile/diagnostic hash，测试缺 expected 时失败，更新使用显式命令。

测试：新增 `tests/unit/baseline-manifest.test.ts`，覆盖缺文件、额外 expected、hash 变化和稳定排序。

验收：普通测试永不写文件。

## Story B：实现 diff 分类与 allowlist

交付：分类 byte/semantic/defect/breaking diff；allowlist 必须包含 RFC、原因、审核和到期条件。

测试：新增 `tests/unit/compatibility-diff.test.ts`，覆盖每类差异、过期/无 RFC allowlist 拒绝。

验收：AST 等价不能自动替代 legacy 字节兼容。

## Story C：接入 CI compatibility report

交付：CI 输出 Profile/Markdown/diagnostics 汇总，未登记差异失败，正文只显示截断摘要。

测试：新增 `tests/integration/compatibility-report.test.ts`，模拟 clean/diff/allowed/secret 输入。

验收：干净 checkout 可复现，报告不修改 golden。

