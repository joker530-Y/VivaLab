# VivaLab

在 OpenCode 里，用你正在写的 Java 项目练习后端面试。打开项目根目录，输入 `/viva start`。面试官会从具体方法切入，先问业务决策，再根据你的选择追问边界条件和验证方案。

比如你说“发消息超时就回补库存”，下一题可能会问“如果消息已经入队，只是确认丢了呢？”

## 让 OpenCode 帮你安装

需要完整 JDK 21（终端能执行 `java -version`）以及支持插件 API 的 OpenCode 2.x。测试环境为 Windows、OpenCode 2.6.5。把下面这段话发给能执行命令的 OpenCode。

> 请从 https://github.com/joker530-Y/VivaLab 全局安装 VivaLab。先检查 java -version 和 opencode plugin list，已有 VivaLab 就不要重复安装。否则执行 opencode plugin add github:joker530-Y/VivaLab，完成后再用 opencode plugin list 核实。不要改当前项目或覆盖其他配置。告诉我是否需要重启。

也可以自己执行以下命令。

```sh
opencode plugin add github:joker530-Y/VivaLab
opencode plugin list
```

完全退出并重新打开 OpenCode，在 Java 工程里新开对话。若桌面端找不到 CLI，可从 [Releases](https://github.com/joker530-Y/VivaLab/releases/latest) 下载附件 VivaLab-v1.3.0.zip，解压后将 vivalab 文件夹放进 OpenCode 配置目录的 plugins 下。确认目录结构为 `plugins/vivalab/index.js` 和 `plugins/vivalab/ProjectScan.java`。配置目录通常为 `~/.config/opencode`，自定义路径可用 `opencode debug paths` 查询。两种安装方式选一种。

## 开始一场面试

| 输入 | 作用 |
| --- | --- |
| `/viva start` | 默认校招难度，自动选项目场景 |
| `/viva start Order` | 默认校招难度，从包含 Order 的路径或方法切入 |
| `/viva start 实习 Order` | 从包含 Order 的路径或方法切入 |
| `/viva start 进阶 mall-search` | 增加故障、容量和取舍问题 |
| 复盘 | 只点评本场已回答的内容，给出示范回答和练习建议 |
| 换个场景再考我 | 针对本场薄弱点换题强化 |
| 退出面试 | 单独发送这四个字，中途提前退出并恢复完整的开发对话上下文 |

默认模式按类名和方法名归类，随机轮换方向，再抽取一个真实方法。轮换只在当前插件实例内生效，重启或重新加载会重置。指定关键词独立抽取，不占用默认轮次。分类属于启发式判断，可能与实际业务有偏差。

每次只问一题，默认四轮后复盘。先从项目场景切入，再根据回答追问技术原理、异常场景与排查证据。只报技术名会追问生效机制，已说明原理则进一步讨论边界和代价。可以随时提前复盘。复盘或强化点评结束后会自动恢复完整的开发对话上下文，中途也可以单独发送「退出面试」提前退出。复盘后可以继续开发，再单独发「再复盘一下」或「换个场景再考我」。插件按最新开场和作答重建阶段，重新练习时跳过其间的开发消息。澄清和意图识别使用中文规则，复杂表达可能误判。若已明确退出，请重新开场。再次执行 start 会划定新的面试起点。仅传一个参数且不是难度（实习/校招/进阶）时，默认按校招难度作关键词；同时传两个参数时请先写难度，再写关键词。

## 运行方式与边界

- OpenCode 命令优先使用 `JAVA_HOME/bin/java`，未设置或不存在时回退到 `PATH` 中的 `java`。扫描器通过 `--json` 输出结构化 JSON，JDK 编译器 API 只解析语法，不执行项目代码、构建脚本或注解处理器。按导入、标识符和方法调用提取证据，区分业务与测试代码。
- 最多扫描 5000 个 Java 文件、总计 32 MB，单文件上限 512 KB，跳过隐藏目录和常见构建产物。最多选取 18 个方法，项目级技术线索最多 1800 字符。部分语法、动态代理和运行时配置可能无法识别。技术证据来自整个项目，关键词筛选方法样例并跳过无关方法的调用提取，但仍解析项目语法。扫描超时请打开更小的子模块。
- 同一插件实例最多缓存 6 组项目与关键词的扫描摘要。再次启动时核对文件路径、大小及时间戳，变更后重新扫描。未写入磁盘，时间戳未变的特殊替换可重启刷新。
- 相对路径、行号、类与方法名、调用名及技术摘要随提示发送给 OpenCode 当前模型。请确认项目允许共享这些信息。出题和评价依赖模型，静态调用信息无法证明运行时行为。
- 上下文钩子在面试期间仅保留最近开场以来的消息供模型作答。插件不建历史库，不启动 Web 服务。OpenCode 自身仍会保存会话，长对话压缩可能影响复盘完整性。

## 维护

通过包安装时，用 `opencode plugin update github:joker530-Y/VivaLab` 更新插件，用 `opencode plugin remove github:joker530-Y/VivaLab` 卸载。手动安装时替换或移除上述 vivalab 文件夹。重启后生效。

开发测试需要 Node.js 22+ 和 JDK 21。在仓库根目录运行 `npm test`，无需安装 npm 依赖。

[MIT License](LICENSE)
