# Defuddle 来源与上游关系（Attribution）

本项目（HTML2What successor engine）从 [kepano/defuddle](https://github.com/kepano/defuddle) 分叉而来，
以原项目 `0.19.4` 为冻结来源；当前独立 Profile/exporter 基线见现役架构。本文件是发布（RFC-5304 Story A）的必需输入：
`scripts/release/check-metadata.mjs` 会解析下方机器可读块并逐字段校验。

## 机器可读元数据

以下 HTML 注释块内的字段是稳定契约，供发布检查脚本读取。修改字段名前必须同步更新
`scripts/release/check-metadata.mjs` 与其测试。

<!-- defuddle-attribution
upstream-repository: https://github.com/kepano/defuddle.git
upstream-version: 0.19.4
upstream-frozen-commit: d4c4bad0dc96ca31b2383328e38061cc1490db47
fork-repository: https://github.com/ZeyrMe/HTML2What.git
license: MIT
license-file: LICENSE
fork-scope: successor-engine
-->

| 字段 | 值 | 说明 |
| --- | --- | --- |
| `upstream-repository` | `https://github.com/kepano/defuddle.git` | 上游来源仓库 |
| `upstream-version` | `0.19.4` | 冻结时的上游 tag |
| `upstream-frozen-commit` | `d4c4bad0dc96ca31b2383328e38061cc1490db47` | 冻结来源 commit，移植/回归的对照锚点 |
| `fork-repository` | `https://github.com/ZeyrMe/HTML2What.git` | 当前 fork 仓库 |
| `license` | `MIT` | 上游与本 fork 的许可证，见根目录 [`LICENSE`](../LICENSE) |
| `license-file` | `LICENSE` | 许可证全文文件 |
| `fork-scope` | `successor-engine` | 仅 successor engine；浏览器扩展是独立项目 |

## 许可证与版权

MIT License，见仓库根目录 [`LICENSE`](../LICENSE)。保留 Defuddle 原作者版权声明；
本项目新增修改按 MIT 条款发布，未改变上游许可证。

## Fork / 移植范围

- 本仓库只实现 successor engine（core、handlers、official rules、exporters 的模块化单体）。
- 不包含浏览器扩展代码（`chrome.*`、popup、picker、storage、permissions、订阅更新）。
- 目标架构见 [docs/architecture.zh-CN.md](architecture.zh-CN.md)，与上游 `0.19.4` 行为基线保持区分。

## 主要变更记录

从冻结 commit 以来的主要变更（按时间顺序追加，不重写历史条目）：

| 日期 | 变更 | 备注 |
| --- | --- | --- |
| 冻结时 | 建立严格类型约束（`strict`、`noImplicitAny`、`noUncheckedIndexedAccess`、禁 `any`） | 见 [engineering-constraints.zh-CN.md](engineering-constraints.zh-CN.md) |
| 冻结时 | 引入 DOM 实现边界与宿主全局边界 lint | DOM-facing 代码走注入 ports/adapters |
| 冻结时 | 建立测试门禁与 golden fixture 流程 | 行为变更与机械抽取分离 |
| 2026-02 | RFC-5304 Story A：发布元数据生产资产（本文件、`scripts/release/` 检查） | 不改运行时行为 |
| 2026-11-24 | 统一读取边界、接入声明式规则、删除闲置框架；独立包名 `html2what-engine` 和 CLI `html2what` | 本地消费验收，非发布记录 |

## 移植规则

后续从 upstream 移植修复时：

1. 必须在上表记录具体来源 commit；
2. 必须单独运行完整 golden 回归；
3. 不得把上游最新分支自动当作本项目基线。
