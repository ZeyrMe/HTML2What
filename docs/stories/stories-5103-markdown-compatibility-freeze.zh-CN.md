# RFC-5103 Stories：Markdown 兼容门禁

父 RFC：[RFC-5103](../rfc/rfc-5103-markdown-compatibility-freeze.zh-CN.md)  | 替代规划：[RFC-6101](../rfc/rfc-6101-hard-fork-new-engine.zh-CN.md)  | 顺序：A -> B -> C

状态：`superseded`。baseline/diff/allowlist 仅保留历史审计用途；硬分叉不再以旧 Markdown compatibility 作为验收目标。

当前锚点：`tests/fixtures.test.ts` 会消费 expected；缺失 baseline 行为需收紧。目标边界：`tests/harness/compatibility/` 与 CI scripts。

## Story A：建立只读 baseline manifest

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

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

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

**实现**：`scripts/compatibility/diff-classifier.mjs`（DOM-free、依赖-free，仅 `node:` 内置模块，不依赖 Story A 脚本的可导入性）。以 Story A baseline manifest 与 current manifest 为输入，比较 Markdown / Profile / diagnostics artifact 的 UTF-8 SHA-256 字节 hash：

- 比较范围：Markdown / Profile / diagnostics artifact 的字节 hash 差异，**以及每条 fixture 的 `fixture.sha256` 输入变化**（`kind: "fixture"`，`path` 即 fixture 路径）：fixture 输入变化同样默认 `byte`，既可经 allowlist/classification 显式登记（例如配合 `defect`/`breaking` 分类），否则 fail-closed 报未登记；报告排序仍按 `(fixture, path)` 稳定。任何 hash 差异默认分类为 `byte`；调用方可通过 `--classifications <json>`（数组 `{fixture, path, category}`，字段精确、拒绝重复与未变化项）显式声明 `semantic`/`defect`/`breaking`。AST/semantic 等价绝不自动判定——工具不做任何等价推导，semantic 仅接受人工显式声明，且仍必须登记 allowlist 才放行（fail-closed）。
- 分类条目必须锚定真实 hash diff：指向未变化或不存在的条目直接 exit 1。

**接口**：

```bash
node scripts/compatibility/diff-classifier.mjs \
  --baseline docs/generated/release/markdown-baseline-manifest.json \
  --current <manifest> \
  [--allowlist <path>] [--classifications <json>] [--json]
```

- 退出码：0 = 无 diff 或全部已登记且非 breaking；1 = 存在未登记/breaking 差异或任何 schema/校验错误；2 = 命令行参数错误。`--help` 输出用法。
- 输出确定性 JSON（`--json`）或人读摘要：逐项 `fixture/path/kind/category/status`（status ∈ allowed|unregistered|breaking），按 `(fixture, path)` 稳定排序；只含相对路径、分类、状态、计数——无绝对路径、无时间戳、无正文、无秘密全文。同输入两次运行字节一致。

**allowlist schema**（每条字段精确，拒绝未知/缺失字段）：

```json
{ "fixture": "tests/fixtures/x.html", "path": "tests/expected/x.md",
  "category": "byte", "reason": "…", "rfc": "RFC-5103",
  "reviewer": "alice", "expires": "2999-01-01" }
```

- `category` 仅 `byte|semantic|defect|breaking`；allowlist 条目 category 必须与实际分类一致，不一致按未登记处理。
- `rfc` 必须匹配 `RFC-<数字>`；`reviewer` 非空；`expires` 为 ISO `YYYY-MM-DD` 合法日历日期（拒绝 02-30 等翻转日期）且不得早于当天，过期条目在加载即拒绝。
- 重复 `fixture`+`path` key 拒绝；条目匹配不存在或未变化项（stale）拒绝而非忽略，必须清理。
- **breaking 永不静默放行**：即使已登记，status 仍为 `breaking` 且 exit 1，需显式重建 baseline。

**manifest 校验**：baseline/current 均按 Story A schema 严格校验（未知字段、非法 hash、绝对/含 `..`/反斜杠路径、重复 fixture、counts 求和不符均 exit 1），并拒绝两 manifest fixture 集不一致、同一 fixture 的 artifact 集变化（路径变更/数量变更/diagnostics 出现性变更）。

**仓库默认策略**：`docs/generated/release/compatibility-allowlist.json`（默认空 entries，`--allowlist` 缺省时使用；默认文件缺失视为空 allowlist 即 fail-closed，显式指定却不存在则 exit 1）。策略文档：`docs/generated/release/compatibility-allowlist-policy.zh-CN.md`。

**边界**：未修改 `tests/**`、未写入 `tests/expected`、未自动更新任何 golden；未修改 `package.json`。脚本内无显式 `any`（类型以 `unknown` + 结构化 `@typedef`（`Artifact`/`ManifestEntry`/`Manifest`/`AllowlistEntry`/`Diff`）处理），`npm run lint:types` 与 `npm run typecheck` 均通过。

**执行 Agent 自测**（临时输入文件于验证后删除，未触碰仓库 `tests/**`）：

| 场景 | 结果 |
| --- | --- |
| baseline == current，无 diff | exit 0，summary 全零 |
| 1 处 markdown + 1 处 profile + 1 处 fixture 输入变化且无 allowlist | exit 1，3 项 unregistered/byte（含 `kind=fixture`） |
| 上述三类均登记 allowlist（byte + semantic + defect，含 `--classifications`） | exit 0，3 项 allowed，fixture 变化以 `kind=fixture`/`category=defect` 报告 |
| fixture 输入变化已登记但缺分类（allowlist=defect、实际=byte） | exit 1，按未登记处理 |
| allowlist category 与实际分类不一致（semantic 登记、实际 byte） | exit 1，按未登记处理 |
| fixture 集不一致（current 缺 fixture） | exit 1，fixture-set 错误 |
| manifest 未知字段 / 非法 hash / 绝对路径 | exit 1 |
| allowlist 未知字段 / 缺 reviewer / 非法 category / 非法 RFC（`5103`） | exit 1 |
| `expires` 非法日历日期（`2026-02-30`）/ 已过期（`2020-01-01`） | exit 1 |
| allowlist 重复 key / stale 条目（匹配不存在项） | exit 1 |
| classification 指向未变化项 / 指向不存在项 | exit 1 |
| 已登记 breaking（分类 + allowlist 均 breaking） | status=breaking，exit 1（不静默放行） |
| 未登记 breaking 分类 | exit 1 |
| 显式 `--allowlist` 文件不存在 / `--baseline`/`--current` 缺失 / 未知参数 | exit 1 / exit 2 / exit 2 |
| 同输入两次 `--json` 输出（含 fixture 变化场景） | 字节一致 |
| `rg '\bany\b'` 检查脚本内显式 `any` | 无（仅英文注释中的普通词义 any）；`npm run lint:types` 通过 |

交付：分类 byte/semantic/defect/breaking diff；allowlist 必须包含 RFC、原因、审核和到期条件。

测试：新增 `tests/unit/compatibility-diff.test.ts`，覆盖每类差异、过期/无 RFC allowlist 拒绝；聚焦测试 `11/11` 通过。

验收：AST 等价不能自动替代 legacy 字节兼容。（工具不做任何等价推导，semantic 仅人工显式声明且仍需登记。）

## Story C：接入 CI compatibility report

### 状态：已实现（执行 Agent 自测通过，主 Agent 独立验收通过）

**实现**：`scripts/compatibility/compatibility-report.mjs`（DOM-free、依赖-free，仅 `node:` 内置模块）。**不复制语义**：Story B 的 `diff-classifier.mjs` 被重构为可直接 import 的共享纯模块（导出 `validateManifest` / `readJson` / `loadAllowlist` / `loadClassifications` / `computeDiffs` / `classifyDiffs` / `assertNoStaleAllowlistEntries` / `ValidationError`，CLI 入口仅在被直接执行时运行，采用 realpath 比对避免 macOS 符号链接误判），report 工具只读导入这些函数——manifest 校验、diff 分类、allowlist fail-closed 语义与 classifier **完全同一实现**，无子进程、无环境相关路径。AST/semantic 等价仍绝不自动判定为兼容；breaking 永不静默放行；stale/过期/重复/字段不精确的 allowlist 条目均拒绝。

**CI 接入命令**（package.json 已新增，未改动任何现有 test 更新命令）：

```bash
# 1. 生成 current manifest（只读扫描 tests 树，不写任何文件）
node scripts/compatibility/baseline-manifest.mjs > docs/generated/release/markdown-current-manifest.json
# 2. 生成报告（默认 allowlist：docs/generated/release/compatibility-allowlist.json）
npm run compatibility:report            # = node scripts/compatibility/compatibility-report.mjs \
  --baseline docs/generated/release/markdown-baseline-manifest.json \
  --current docs/generated/release/markdown-current-manifest.json
```

完整参数：`--baseline <manifest> --current <manifest> [--allowlist <path>] [--classifications <json>] [--max-detail-chars <n>] [--json] [--help]`。仓库 manifest 路径均为仓库相对 POSIX 路径。

**退出码**（与 classifier 一致）：0 = clean 或全部已登记且非 breaking；1 = 未登记/breaking 差异或任何 schema/校验错误（含 manifest 不存在）；2 = 参数错误（含 `--max-detail-chars` 越界/非整数）。

**报告 schema**（确定性 JSON，同输入两次运行字节一致）：

```json
{
  "schemaVersion": 1,
  "tool": "scripts/compatibility/compatibility-report.mjs",
  "story": "RFC-5103/Story-C",
  "classifier": "scripts/compatibility/diff-classifier.mjs",
  "baseline": "…", "current": "…", "allowlist": "…",
  "classifications": null,
  "maxDetailChars": 240,
  "summary": {
    "byKind": {
      "markdown":  { "total": 0, "allowed": 0, "unregistered": 0, "breaking": 0 },
      "profile":    { "total": 0, "allowed": 0, "unregistered": 0, "breaking": 0 },
      "diagnostics":{ "total": 0, "allowed": 0, "unregistered": 0, "breaking": 0 },
      "fixture":   { "total": 0, "allowed": 0, "unregistered": 0, "breaking": 0 }
    },
    "totals": { "diffs": 0, "allowed": 0, "unregistered": 0, "breaking": 0 },
    "exitCode": 0
  },
  "items": [
    { "fixture": "tests/fixtures/x.html", "path": "tests/expected/x.md",
      "kind": "markdown", "category": "byte", "status": "unregistered",
      "summary": "unregistered byte difference in markdown artifact" }
  ]
}
```

**截断与隐私**：报告不含 hash、不含 fixture/expected 正文、不含 allowlist reason 全文、不含输入内容、不含秘密、不含绝对路径与时间戳。逐项仅保留 `fixture/path/kind/category/status` 加一条固定模板生成的 `summary`；`--max-detail-chars`（默认 240，合法范围 16..4096，越界/非整数 exit 2）限定每项每个字符串字段的序列化长度上限，超长截断并以 `…` 结尾，保证单项输出不超预算。人读模式（无 `--json`）输出同样的截断元数据，不泄露正文。

**边界**：report 只读，不写 `tests/expected`、不更新任何 golden；仅通过导入共享纯模块复用 classifier，不执行子进程；未修改 `tests/**`（现有 `tests/unit/compatibility-diff.test.ts` 11/11 与 `tests/unit/baseline-manifest.test.ts` 12/12 重构后全部通过）；脚本内无显式 `any`，`npm run lint:types` 通过。

**执行 Agent 自测**（临时输入于仓库根 `.compat-tmp/` 验证后删除，未触碰 `tests/**`）：

| 场景 | 结果 |
| --- | --- |
| baseline == current（209 fixtures） | exit 0，四类 byKind 全零，两次 `--json` 字节一致 |
| 1 markdown + 1 profile + 1 fixture 输入 hash 变化，无 allowlist | exit 1，3 项 unregistered/byte，byKind 分别计数 |
| 上述三类均登记 allowlist（byte/defect/semantic）+ `--classifications` | exit 0，3 项 allowed，fixture 变化以 `kind=fixture`/`category=defect` 报告 |
| allowlist 中埋入秘密文本（reason） | 报告 JSON 中 grep 该秘密及 64 位 hex hash 均为 0 次命中 |
| 已登记/未登记 breaking | status=breaking，exit 1，不静默放行 |
| stale allowlist（对 clean 输入）/ 过期 expires / 显式 allowlist 不存在 / manifest 不存在 | exit 1 |
| `--max-detail-chars` 8 / 99999 / abc / 缺 `--baseline` / 未知参数 | exit 2 |
| `--max-detail-chars 20` | 各字段截断至 ≤20 字符，summary 以 `…` 结尾 |
| 人读模式（diff 场景） | 仅输出截断元数据与计数，exit 1 |

交付：CI 输出 Profile/Markdown/diagnostics 汇总，未登记差异失败，正文只显示截断摘要。

测试：新增 `tests/integration/compatibility-report.test.ts`，覆盖 clean/diff/allowed/secret、diagnostics 分组、截断预算、参数错误与 golden 只读；聚焦测试 `7/7` 通过。

验收：干净 checkout 可复现，报告不修改 golden。
