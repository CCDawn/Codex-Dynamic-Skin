# Codex 动态壁纸

<p align="center">
  <strong>中文</strong> · <a href="./README.en.md">English</a>
</p>

Codex 动态壁纸通过本机回环 CDP 给官方 Codex Windows 桌面应用加载外部主题。它保留原生侧栏、项目选择、任务内容和输入框，不修改 WindowsApps、`app.asar` 或应用签名。

## 普通用户：安装

**方式一：安装包（推荐）** —— 从 [GitHub Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases) 下载 `CodexDreamSkin-Setup-vX.Y.Z.exe`，双击按向导安装（当前用户安装、无需管理员权限、可勾选开机自启）；开始菜单会出现「Codex 动态壁纸」。图形界面步骤见 [`docs/install-windows.md`](../docs/install-windows.md)。

**方式二：单文件 EXE** —— 免安装、便携：

1. 下载 [`CodexDreamSkinManager.exe`](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest/download/CodexDreamSkinManager.exe)。
2. 双击运行，点击「添加壁纸」导入图片或视频。
3. 选择壁纸并点击「应用到 Codex」；需要时点击「启动 / 重新应用」。

发布版是自包含的单文件程序，内置经过验证的动态壁纸引擎和 Node.js 运行时。普通用户不需要安装 Node.js、.NET SDK，也不需要手动运行 PowerShell。程序不需要管理员权限。

> 当前发布版尚未进行代码签名，Windows 可能显示“未知发布者”。请只从本仓库 Releases 下载，并核对同页 SHA256。

## 管理器功能

管理器支持：

- 浏览、搜索并预览桌面壁纸库中的 PNG、JPEG、WebP、MP4 和 WebM。
- 扫描 Wallpaper Engine 本地 Workshop 中的视频和 `scene.pkg` 场景；Scene 由管理器一键拉起独立 GPL-3.0 渲染器（`SceneViewer.exe`，独立组件需放入 `scene-runtime` 目录）无头渲染并伺服回环流，Web 壁纸暂不支持。
- 一键启动或重新应用动态壁纸、切换壁纸、暂停/恢复以及还原官方外观。
- 调整「壁纸透出」程度，100% 时视频保持原始画面且整页主题蒙层为零。
- 系统托盘控制和可选的当前用户开机启动。

## 开发者：构建与脚本安装

开发者可使用下列命令构建单文件版本：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\app\build-manager.ps1
```

构建脚本会运行 Windows 回归测试、嵌入本机可信的 Node.js 22+ 运行时、发布自包含
`win-x64` EXE，并执行发布后自检。输出位于 `windows/dist`。

### 源码与脚本运行要求

- Windows 10 或更高版本（x64；安装器声明 Windows 10 为最低版本）。
- 从 Microsoft Store 安装且已注册到当前用户的官方 `OpenAI.Codex` 应用。
- Release Setup.exe 已内置 Node.js；只有从源码运行时才需要 `PATH` 中有 Node.js 22 或更高版本。
- Windows PowerShell 5.1 或更高版本（安装器会在后台调用，普通用户不需要打开它）。

## Release 安装（推荐普通用户）

普通用户请从 [GitHub Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases) 下载
`CodexDreamSkin-Setup-vX.Y.Z.exe`，按 [`docs/install-windows.md`](../docs/install-windows.md) 的图形
界面步骤安装。安装器自带固定 Node 运行时，不需要 clone 仓库或运行 `.ps1`；默认按当前用户安装，
不应要求管理员权限。未签名的新下载偶尔会触发 SmartScreen，按“更多信息 → 仍要运行”即可，
不要关闭 Defender。后续更新运行新的 Setup.exe 覆盖安装，主题和图片会保留。

这些依赖只适用于源码脚本和本地构建，不适用于上面的发布版 EXE。安装脚本需要在 Codex 完全退出后运行。

### 从源码安装

普通用户无需阅读本节。在 PowerShell 中进入仓库的 `windows` 目录，然后运行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\install-dream-skin.ps1
```

安装器会校验官方 Codex Store 包和 Node.js，保存可恢复的外观配置，并初始化本地主题仓库。默认还会创建这些快捷方式：

- `Codex 动态壁纸`：启动或重新应用壁纸。
- `Codex 动态壁纸 - 托盘控制`：打开系统托盘控制。
- `Codex 动态壁纸 - 恢复官方外观`：恢复官方外观并关闭已保存的 CDP 会话。

源码安装命令与日常快捷方式都使用 `RemoteSigned`，不会绕过系统或企业组策略。安装器会先校验运行时副本的 SHA-256，再仅对 `%LOCALAPPDATA%\CodexDreamSkin\engine` 中受管的 PowerShell 副本清除下载区标记。

如需使用自定义端口，可以在安装时传入 `-Port`。端口范围必须是 `1024` 到 `65535`。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\install-dream-skin.ps1 -Port 9444
```

## 更新

先退出 Dream Skin 托盘并关闭 Codex，再更新仓库（`git pull`，或重新下载最新源码），然后重新运行上面的安装命令。安装器会原子替换受管运行时并重建快捷方式；当前主题、已保存主题和导入图片不会被删除。

## 启动与验证

推荐从 `Codex 动态壁纸` 快捷方式启动。它发现 Codex 已经运行时会先询问是否重启。

命令行启动：

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\start-dream-skin.ps1 -PromptRestart
```

启动后运行验证脚本：

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\verify-dream-skin.ps1 `
  -ScreenshotPath "$env:TEMP\codex-dream-skin.png"
```

验证脚本会自动确认：

- CDP 端点只绑定本机回环地址，并且属于当前官方 Codex 包。
- 当前渲染页已经加载预期版本的皮肤。
- 原生侧栏和输入框仍然存在。
- 皮肤装饰层不会拦截鼠标事件。
- 当前为首页时，首页主题结构已经正确加载。

随后用生成的截图检查横向溢出和文字对比度，再分别在首页与普通任务页手动检查项目菜单和输入框交互。完整视觉检查项见 [`references/qa-inventory.md`](./references/qa-inventory.md)。

## 更换和保存主题

打开 `Codex 动态壁纸 - 托盘控制` 后可以：

- 更换 PNG、JPEG、WebP 背景图，或 MP4、WebM 动态壁纸。
- 使用「壁纸透出」滑杆调整覆盖在壁纸上的主题面板：100% 时视频保持原始画面，整页主题蒙层为零；设置会随主题持久化。
- 保存当前主题并从「已保存主题」切换。
- 暂停或继续显示皮肤。
- 重新应用主题，或完整恢复 Codex。

在 DreamSkin.cc 上，对包含完整三件套且通过审核的兼容主题点击“一键换肤”，浏览器会打开
`dreamskin://apply?version=...`。Windows 会显示原生确认框；确认后客户端只从固定的
`https://api.dreamskin.cc` 下载该版本，核对审核元数据、实际字节数和 SHA-256，再执行与手动 ZIP
导入相同的清单、图片与 Safe CSS 校验并切换主题。若当前没有可验证的皮肤会话，客户端会先启动或重启
Codex，并验证磁盘上的当前主题与可见主题一致；只有建立了可回滚的旧主题基线后，才会写入下载的新主题。
确认前请保存输入。链接不能指定任意下载地址、文件路径或命令，也不能静默应用；不完整的旧主题仍会被客户端拒绝。

导入图片必须是纯背景，不要使用包含窗口、侧栏、输入框、文字或按钮的效果截图。图片上限为 10 MB；宽或高不能超过 16384 像素，总像素不能超过 5000 万。

新的正式 Studio ZIP 必须包含 `manifest.json`、非空 `theme.json`、非空 `theme.css`、恰好一张 `background.webp|jpg|png`，并可选
带 `LICENSE.txt`、`manifest.sig`；文件直接位于根目录或只包一层主题目录。本地简化包也必须恰好包含
`theme.json`、`theme.css` 与其引用图片，且只应来自可信来源。压缩文件上限 32 MiB、最多
32 个条目、解压后最多 64 MiB；路径穿越、链接/reparse、嵌套压缩包和未注册文件会被拒绝。正式包还会
核对平台、最低客户端版本及清单中每个负载文件的大小与 SHA-256。Safe CSS 会在本机导入和每次应用时
复验，通过后只作用于 12 个注册部件；升级前已有的无 CSS legacy 主题仍可切换且不会注入额外 CSS。
预留签名当前不验证。导入只加入主题库，不会改动当前主题；重复内容不会再次写入。同 ID 的新版本会在确认
旧目录身份后原地更新；只有语义指纹完全一致的旧版 `-2`/`-3` 同族目录才会被清理，名称本身不能证明重复，
身份不明时会保留并拒绝覆盖。

也可从托盘选择“打开主题文件夹”，手动把已解压、且直接包含 `theme.json`、`theme.css` 与背景图的完整目录移动到
`%LOCALAPPDATA%\CodexDreamSkin\themes\`。重新打开托盘菜单后即可看到；不要再套一层目录。手动目录
不会经过 ZIP 导入器的归档校验，请只移动可信内容。

动态壁纸始终静音、循环且不拦截鼠标操作；Codex 页面隐藏时会暂停普通视频，并中止 Scene 在 Chromium 中的流读取，重新显示后再连接。视频上限为 128 MB，并通过有界 CDP 分块传入当前 renderer，不会上传到网络，也不会把整段视频嵌入启动脚本。Wallpaper Engine 的超 1080p 视频在首次应用时会生成本地 1080p 流畅代理，缓存位于 `%LOCALAPPDATA%\CodexDreamSkin\media-cache`；原 Workshop 文件不会被修改，仍会在每次刷新时校验。当前 MVP 不提供声音、播放列表或 Live2D。

Scene 支持自 v1.8.0 起由管理器一键拉起与伺服，但渲染器仍是独立组件：`SceneViewer.exe` 必须放在 `%LOCALAPPDATA%\CodexDreamSkin\scene-runtime`，并随附 GPL-3.0 许可证与对应源码信息（MIT 仓库不分发 GPL 二进制）。主程序只通过标准输入和带随机令牌的 `127.0.0.1` HTTP 接口与其通信；不会把 GPL 二进制嵌入 MIT 管理器。场景兼容性验证仍在持续进行。

## 恢复与卸载快捷方式

恢复官方外观；如果 Codex 正在运行，确认后关闭并重新打开：

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\restore-dream-skin.ps1 `
  -RestoreBaseTheme -PromptRestart
```

如需同时删除动态壁纸工具创建的快捷方式，再增加 `-Uninstall`：

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\restore-dream-skin.ps1 `
  -RestoreBaseTheme -PromptRestart -Uninstall
```

`-RecoverConfigBackup` 用于明确恢复安装前的完整 `config.toml` 备份。它会先保存当前配置，只应在配置损坏且普通的 `-RestoreBaseTheme` 无法解决时使用。

## 文件与日志位置

| 用途 | 路径 |
|------|------|
| 动态壁纸状态根目录 | `%LOCALAPPDATA%\CodexDreamSkin` |
| 当前主题 | `%LOCALAPPDATA%\CodexDreamSkin\active-theme` |
| 已保存主题 | `%LOCALAPPDATA%\CodexDreamSkin\themes` |
| 导入图片归档 | `%LOCALAPPDATA%\CodexDreamSkin\images` |
| 会话状态 | `%LOCALAPPDATA%\CodexDreamSkin\state.json` |
| 注入器日志 | `%LOCALAPPDATA%\CodexDreamSkin\injector.log` |
| 注入器错误日志 | `%LOCALAPPDATA%\CodexDreamSkin\injector-error.log` |
| 验证日志 | `%LOCALAPPDATA%\CodexDreamSkin\verify.log` |
| Codex 配置 | `%USERPROFILE%\.codex\config.toml` |

更完整的平台路径说明见 [`../docs/platforms.md`](../docs/platforms.md)。

## 常见问题

### 找不到 Node.js

运行 `node --version`，确认版本为 22 或更高，并重新打开 PowerShell 让新的 `PATH` 生效。

### 找不到官方 Codex 包

运行：

```powershell
Get-AppxPackage -Name OpenAI.Codex
```

脚本只接受已注册的官方 Store 包，不会从任意可执行文件路径启动 Codex。

### 安装器要求关闭 Codex

关闭所有 Codex 窗口后再运行安装器。安装期间必须保持配置和应用状态稳定。

### 杀毒软件报告旧版托盘快捷方式

旧版托盘快捷方式同时使用隐藏 PowerShell 和 `ExecutionPolicy Bypass`，可能触发基于行为特征的 LNK 告警。不要直接加入白名单；更新源码并重新运行安装器，让快捷方式改用 `RemoteSigned`。如果新版仍然报警，请保留隔离状态，并在 Issue 中附上杀毒软件名称、版本、告警名称和快捷方式属性，不要上传密钥或私人数据。

### 端口被占用

没有显式指定 `-Port` 时，启动脚本会从默认端口 `9335` 开始寻找空闲端口。显式端口被其他进程占用时，改用另一个端口，不要关闭身份不明的监听进程。

### 验证找不到 CDP 端点

通过 `Codex 动态壁纸` 快捷方式启动 Codex，再运行验证脚本。普通 Codex 启动方式不会打开动态壁纸所需的调试会话。

Codex Store `26.715.10079.0` 起，owl runtime 可能把应用包激活参数转换为 `codex://` 路径。当前启动器会识别这一行为，并对同一个已验证 Store 包内的精确 `ChatGPT.exe` 尝试一次原始参数回退；不会修改文件或 WindowsApps 权限。

Issue #235 的实机结果已经确认两种独立失败：`26.715.10079.0` 的 WindowsApps ACL 会返回 `access-denied`；`26.721.3404.0` 可保留原始 CDP 参数，但 production runtime 仍不监听端口。两种结果都意味着当前 Codex/Windows 组合无法在项目安全边界内启用皮肤；该回退目前是安全诊断与回滚机制，不是对受影响 owl 版本的兼容性保证。不要接管 WindowsApps 所有权或修改官方包；请保留完整错误并关注 Issue #235 的上游兼容状态。

如果调试启动或可见渲染验证失败，启动器会先确认本轮启动的 Codex 已全部关闭，再只恢复本次改动且仍保持原值的外观键；较新的配置编辑会保留，不会被整份旧备份覆盖。marker/config 写入前会保存有界的 `preparing` 事务；进程被强制结束后，下次受锁操作会按写入前、预期写入值和当前值三方比较恢复。若无法确认 Codex 已关闭或安全完成恢复，一键换肤会保留当前主题文件和旧主题快照，不与仍在运行的应用竞争写入。此机制不代表受影响的官方 Codex 版本已经恢复 CDP 支持。

### Codex 更新后皮肤失效

重新运行安装器和启动快捷方式。脚本会重新发现当前注册的 Store 包，不依赖旧版本的可执行文件路径。

提交问题时请从仓库的 [Issue 提交页](https://github.com/CCDawn/Codex-Dynamic-Skin/issues/new/choose) 选择 Bug 模板，附上系统版本、Codex 来源、复现步骤和相关日志片段。请删除密钥、`auth.json`、中转 token 和私人对话内容。

## 安全边界

- CDP 只绑定 `127.0.0.1`，但没有身份认证；同一台电脑上的其他进程仍可能连接并读取或控制 renderer。
- 暂停主题或只停止 injector 不会关闭正在运行的 Codex 调试端口；执行带重启的完整恢复，或退出全部 Codex 后从官方普通入口重新打开，风险窗口才结束。
- 不修改官方 Codex 安装目录、WindowsApps、`app.asar` 或签名。
- 不写入 API Key、Base URL 或模型供应商配置。
- 恢复脚本只会控制经过包身份、进程路径和会话状态校验的 Codex 进程。
- 完整威胁模型与操作建议见 [`../SECURITY.md`](../SECURITY.md)。

维护者和代理使用的实现约束见 [`SKILL.md`](./SKILL.md)，运行时排错细节见 [`references/runtime-notes.md`](./references/runtime-notes.md)。

## v1.12.0 播放与配色

管理器分别显示目标和实测帧率。没有新样本时不会拿目标值代替。兼容解码表示原生视频管线失败后启用了 WebCodecs 软件优先路径。它支持常见的非分片 H.264 MP4，不保证覆盖 WebM、带旋转元数据的视频或场景流。兼容播放按需读取视频数据，优先使用浏览器的视频合成器。若合成器不可用或迟迟没有出帧，则改用原尺寸画布。管理器按实际出帧统计，切换时保留已记录的丢帧数。兼容播放仍可能增加 CPU 和内存占用。

**遇到黑屏或视频卡住时**，先看管理器里的实测帧率。若兼容播放已恢复出帧，无需重启。若仍提示解码失败，保存工作并完全退出 Codex，再用 `start-dream-skin.ps1 -SoftwareVideoDecode` 启动。这个参数只在启动客户端时生效，无法给运行中的进程补加。要恢复默认解码，退出后不带这个参数重新启动。

默认让客户端选择解码器。软解可能提高 CPU 占用，建议只在排查兼容性时使用。启动参数只能说明请求了哪种模式，确认实际硬解还要看播放时的解码器和 GPU 视频解码引擎活动。

本地视频通过文件校验后，客户端优先在本机读取并保存一份播放快照。切换主题时，旧视频只保留最后一帧，原解码器随即释放。缺少文件读取接口的客户端仍可分块加载。如果视频在读取时发生变化，请选择保存完成的文件重试。

兼容解码器只读取符合限制的 MP4。视频索引（`moov` 内容）最多 16 MiB，单个压缩视频样本最多 8 MiB。原生播放正常的视频不受这两项限制。

视频或场景被完全遮挡两次采样后暂停，恢复可见时继续。多窗口无法确定目标时保留播放。以下为启动前可选的进程环境变量。

- `CODEX_DREAM_SKIN_POWER_MONITOR=0` 关闭外部窗口采样进程。客户端本身的隐藏暂停仍然生效。
- `CODEX_DREAM_SKIN_POWER_PAUSE=0` 关闭完全遮挡自动暂停。
- `CODEX_DREAM_SKIN_BATTERY_SAVER=1` 使用电池时优先复用已有的本地 24 fps 副本。
- `CODEX_DREAM_SKIN_IDLE_SAVER=1` 两分钟没有系统输入后采用同样策略。恢复输入时切回手动档位。

两种节能策略默认关闭。先手动切到节能档生成副本，再切回平时的档位。找不到匹配副本时继续使用当前视频，避免在电池供电时转码。

要给当前静态壁纸配一张深色图，将 PNG 放在 `%LOCALAPPDATA%\CodexDreamSkin\appearance-pairs\<原图 SHA-256 小写十六进制>.png`。以原始图片文件内容计算哈希。保持外观跟随客户端。约 30 秒内重新检测，移除该文件即可取消配对。主题 ZIP 不包含此本机选项。
