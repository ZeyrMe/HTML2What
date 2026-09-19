# Defuddle 来源与上游关系

本项目从 [kepano/defuddle](https://github.com/kepano/defuddle) 分叉而来，保留原项目 `0.19.4` 的行为基线。

| 项目 | 记录 |
| --- | --- |
| 来源仓库 | `https://github.com/kepano/defuddle.git` |
| 来源版本 | `0.19.4` |
| 冻结来源 commit | `d4c4bad0dc96ca31b2383328e38061cc1490db47` |
| 当前 fork | `https://github.com/ZeyrMe/HTML2What.git` |
| Git remotes | `origin` 指向 fork；`upstream` 指向来源仓库 |
| 许可证 | MIT，见仓库根目录 [`LICENSE`](../LICENSE) |
| 版权 | 保留 Defuddle 原作者版权声明；本项目新增修改按 MIT 条款发布 |

当前修改集中在严格类型、动态数据边界、DOM 实现边界和测试门禁。它们不改变“浏览器扩展另立项目”的范围约束。后续从 upstream 移植修复时，必须记录具体 commit，并单独运行完整 golden 回归；不得把上游最新分支自动当作本项目基线。
