# P2.1 输入来源、克隆策略与错误码

状态：`deferred`  | 父 PRD：[P2.1 处理上下文与不可变输入副本](./p2-1-context-clone.zh-CN.md)

本文是 P2.1 交付物「输入来源、克隆策略和错误码的短文档」的落地文档，描述当前代码中已经稳定的输入契约、URL 解析优先级、所有权克隆策略和闭集错误码。对应实现锚点：

- `src/core/input/contracts.ts` — `ReadInput` 校验与 `InputErrorCode`
- `src/core/input/create-context.ts` — 有效 URL 解析与 `UrlSource`
- `src/dom/contracts.ts`、`src/dom/clone-document.ts` — clone port 与标准 adapter、`CloneErrorCode`
- `src/defuddle.ts` — 入口接桥（`DefuddleInputError` / `DefuddleCloneError`）

## 输入来源

一次读取的输入是 `ReadInput`（RFC-2101）：

| 字段 | 说明 |
| --- | --- |
| `document` | 宿主提供的 `Document`（linkedom / JSDOM / 浏览器均可），仅要求结构满足 `DomDocumentInput` |
| `html` | 原始 HTML 字符串；纯空白字符串被拒绝 |
| `url` | 显式 canonical URL，优先级最高的 URL 来源 |

`document` 与 `html` 至少提供一种，否则产生 `missing-content` 错误。

### 有效 URL 优先级

有效 URL（effective URL）按严格优先级解析，来源记录在 `ProcessingContext.source.urlSource`：

1. `explicit` — `ReadInput.url`
2. `document` — 输入 `Document` 自身的 `URL`（空白视为缺失，不会挤掉 fallback）
3. `fallback` — `ReadOptions.fallbackUrl`（调用方兜底）
4. `none` — 无任何可用 URL，`source.url` 为 `undefined`

参与解析的 URL（显式、document URL、fallback）都必须是绝对 URL，否则返回结构化 `invalid-url` 错误，不做静默降级。响应 URL（response URL）目前没有来源：`read()` 默认不发起网络请求，该来源由后续 source adapter（RFC-4101）显式引入后并入同一优先级测试。

## 克隆策略

调用方提供的 `Document` 视为只读（RFC-2102）。`parse()` 入口在**任何**可能改写 `srcSet`、lazy image、`noscript` 或执行 removal 的操作之前，通过 `cloneDocument()` port 深克隆出引擎持有的 working document；之后所有阶段只持有该副本引用。

标准 adapter（`src/dom/clone-document.ts`）的保证：

- 深克隆，副本与源文档不共享任何节点（`isolation-violation` 检查）。
- 保留 doctype、head/base/meta、template/noscript/script 文本和源 URL（linkedom 克隆缺失 URL 时补写回副本）。
- script 永不执行；`defaultView` 替换为最小冻结工作窗口（仅携带 `DOMParser`、`MutationObserver`），不携带 layout 能力。
- 克隆失败返回结构化 `CloneError`，**绝不回退到修改调用方原文档**；debug 模式同样不可突破不可变保证。
- 入口克隆耗时计入 `profile.cloneDocument`（`tests/perf.test.ts` 有预算断言）。

不变性回归测试：`tests/no-mutate-live-doc.test.ts`（srcSet/lazy/noscript/`removeImages: true` 连续两次解析）、`tests/contract/live-dom-immutability.test.ts`（fixture 指纹）、`tests/contract/dom-clone.test.ts`（linkedom + JSDOM 双后端）。

## 错误码

两套闭集结构化错误码，均不抛出难以定位的内部异常：

### 输入校验（`InputErrorCode`，经 `DefuddleInputError.code` 暴露）

| 错误码 | 触发条件 |
| --- | --- |
| `missing-content` | `document` 与 `html` 均未提供 |
| `empty-html` | `html` 为纯空白字符串（即使同时提供了 `document` 也拒绝） |
| `invalid-url` | 显式 URL、document URL 或 fallbackUrl 不是绝对 URL |

### 克隆（`CloneErrorCode`，经 `DefuddleCloneError.code` 暴露）

| 错误码 | 触发条件 |
| --- | --- |
| `invalid-source` | 输入不是可克隆的 `Document`（无 documentElement / 无 `cloneNode`） |
| `clone-failed` | `cloneNode(true)` 抛出、产物不完整、template 镜像或工作窗口安装失败 |
| `isolation-violation` | 副本与源共享根节点 |
| `url-mismatch` | 副本 URL 无法对齐源 URL |

公共 `read()` API 在此之上再投影为 RFC-5301 的闭集 `PublicApiErrorCode`（`READ_INPUT_INVALID` / `READ_FAILED` 等，见 `src/public/errors.ts`）。错误码是稳定契约：新增或改名必须同步更新本表与 `tests/unit/read-input-contracts.test.ts`、`tests/contract/dom-clone-errors.test.ts`、`tests/contract/read-error-propagation.test.ts`。
