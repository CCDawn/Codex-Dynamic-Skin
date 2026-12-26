<h1 align="center">Codex 动态壁纸</h1>

<p align="center">
  <strong>给 Codex 桌面端换上喜欢的图片或视频。</strong><br>
  保留原生侧栏和输入框，随时恢复官方外观。
</p>

<p align="center">
  <strong>中文</strong> · <a href="./README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/CCDawn/Codex-Dynamic-Skin?style=flat-square&color=f47f9c"></a>
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases"><img alt="累计下载" src="https://img.shields.io/github/downloads/CCDawn/Codex-Dynamic-Skin/total?style=flat-square&color=ad6fe8"></a>
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/CCDawn/Codex-Dynamic-Skin/ci.yml?branch=main&style=flat-square&label=CI"></a>
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/CCDawn/Codex-Dynamic-Skin?style=flat-square"></a>
</p>

<p align="center">
  <img src="docs/images/wallpaper-demo.gif" alt="Windows 版 Codex 实录，同一张动态壁纸从浅色模式切换到深色模式" width="752">
</p>

<p align="center">
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest"><strong>下载安装包</strong></a> ·
  <a href="#windows-安装">Windows</a> · <a href="#macos-安装">macOS</a> · <a href="#linux-安装">Linux</a><br>
  <a href="./docs/showcase.md">八款 Windows 主题</a> · <a href="#性能档位">性能档位</a> · <a href="#接入-wallpaper-engine">Wallpaper Engine</a> ·
  <a href="#常见问题">常见问题</a>
</p>

## 选择平台

三端都能使用 PNG、JPEG、WebP 图片，导入经过 Safe CSS 校验的主题 ZIP，保存和切换主题，也能恢复官方外观。

| 平台 | 操作入口 | 动态壁纸 |
|---|---|---|
| [Windows](#windows-安装) | 桌面管理器和托盘 | MP4、WebM、Wallpaper Engine 视频和场景 |
| [macOS 13+](#macos-安装) | 菜单栏 Studio | 仅支持静态图片 |
| [Linux amd64](#linux-安装) | `dreamskin` 终端菜单 | 内置极光、星空 |

**版本说明**　首图来自 Windows 开发版。从 v1.11.0 起，Windows 和 Linux 提供三档性能设置，Linux 还可单独调节图片浓度。请按所选 [Release](https://github.com/CCDawn/Codex-Dynamic-Skin/releases) 的附件列表下载，核对同一版本的 `SHA256SUMS.txt`。

## Windows 安装

1. 从 Microsoft Store 安装官方 Codex 桌面应用，启动一次。保存工作并完全退出 Codex。
2. 下载并运行 `CodexDreamSkin-Setup-vX.Y.Z.exe`。安装器内置 Node.js，按当前用户安装，无需管理员权限。
3. 从开始菜单打开 **Codex 动态壁纸**，点击 **添加壁纸**，选择本地图片、MP4 或 WebM，再点 **应用到 Codex**。本地视频无需安装 Wallpaper Engine。

首次启动会使用独立的 Codex 用户配置，可能需要重新登录。安装时若显示“未知发布者”，请先核对下载来源和文件校验值。详见 [Windows 安装与更新](./docs/install-windows.md)。

### 调整构图和文字对比度

<p align="center">
  <a href="docs/images/screenshot-manager.png"><img src="docs/images/screenshot-manager.png" alt="Windows 管理器左侧为壁纸库，右侧为预览、壁纸浓度和面板透明度滑杆" width="840"></a><br>
  <sub>点击查看管理器原图。此图展示双滑杆，拍摄时尚未加入性能档位。</sub>
</p>

- **主体被裁掉**　点 **调整画面**，在 **填满窗口** 模式下拖动并缩放（100%–300%）。选 **完整显示** 可保留整张图，比例不同时会留边。点 **应用到 Codex** 保存，按 Esc 放弃。
- **背景太抢眼**　调低 **壁纸浓度**，让画面更接近 Codex 的浅色或深色底色。
- **只想让文字更清楚**　保留壁纸浓度，调低 **面板透明度**。输入框、侧栏和消息卡片的底色会更实。

## macOS 安装

先启动一次官方 Codex 并退出。打开 `CodexDreamSkin-vX.Y.Z.dmg`，将 **Codex Dynamic Skin.app** 拖到 **应用程序**。启动后按提示安装或升级引擎，再从菜单栏的 Studio 导入图片、保存和切换主题。详见 [macOS 安装与更新](./docs/install-macos.md)。

## Linux 安装

先启动一次官方 Codex 并退出。需要 Node.js 22 或更高版本。使用 apt 安装 `codex-dream-skin_X.Y.Z_amd64.deb`，或解压 `CodexDreamSkin-vX.Y.Z-linux-amd64.tar.gz` 后进入 `codex-dream-skin` 目录运行 `./install.sh`，后者无需 root 权限。

运行 `dreamskin` 进入终端菜单。首次启动默认无壁纸，按 `5` 选择预设，按 `1` 启动。按 `W` 单独调整当前主题的图片浓度。详见 [Linux 安装与更新](./docs/install-linux.md)。

## 性能档位

在 Windows 管理器右侧选择性能档位，或在 Linux 菜单中按 `P`。想保留快速运动的细节，选默认的 **流畅**。日常办公可先试 **均衡**，用电池时可选 **节能**。三档保持相同的配色、磨砂效果和播放速度，快速运动时低帧率会让动作显得不够连贯。

| 档位 | Windows 视频 | Linux 极光与星空 |
|---|---|---|
| 流畅（默认） | 原播放策略 | 连续更新 |
| 均衡 | 目标 30 fps | 每秒约 30 步 |
| 节能 | 目标 24 fps | 每秒约 24 步 |

- **Windows 视频**　仅当本地或工坊视频超过目标帧率时，才尝试在本机生成低帧率副本。首次生成需要时间，无法识别帧率或转码失败时可能沿用原帧率。从 v1.12.0 起，场景在流畅、均衡、节能三档的目标依次为 30、24、15 fps；v1.11.0 固定为 15 fps。
- **释放等待时间**　当 Codex 报告页面不可见，或壁纸浓度降到 0% 时，文件视频立即暂停。流畅、均衡、节能三档分别在持续暂停 30 秒、15 秒、8 秒后释放解码器。恢复时会从保存的位置重新加载，可能稍有延迟。

## 接入 Wallpaper Engine

在 Windows 上用 Steam 订阅并下载工坊壁纸。打开管理器的 **Wallpaper Engine**，选中作品，点击 **导入到主页**，回到主页点卡片应用。管理器会自动查找各个 Steam 库。列表为空时，先确认作品已下载且类型受支持。

- **视频**　直接引用工坊的 MP4 或 WebM，静音循环播放，单个视频上限为 128 MB。超过 1080p 时会尝试生成等比缩放的本地副本。远程桌面会话中显示静态帧。
- **场景**　`scene.pkg` 依赖 Wallpaper Engine 的本地资源和单独安装的 SceneViewer。横屏最高 1280×720，竖屏最高 720×1280。部分场景无法播放时，管理器会尝试显示工坊预览图。
- **Web 与脚本**　管理器不会运行 Web 壁纸或项目脚本。

<details>
<summary>安装场景渲染器 SceneViewer</summary>

SceneViewer 是独立的 GPL-3.0 组件。安装包不含该组件，管理器也不会自动下载。保留 Wallpaper Engine 安装，并将渲染器放到以下位置。

```text
%LOCALAPPDATA%\CodexDreamSkin\scene-runtime\SceneViewer.exe
```

也可用环境变量 `CODEX_DREAM_SKIN_SCENE_VIEWER` 指定可执行文件的完整路径，管理器优先使用该路径。详见 [Windows 使用说明](./windows/README.md)。

</details>

## 工作原理与安全边界

主题引擎通过本机回环地址 `127.0.0.1` 上的 CDP 连接，在 Codex 窗口内添加背景层。官方安装文件保持原样，壁纸和主题保存在本机。调试端口开启期间，其他本机进程也可能访问它，请避免同时运行不可信的软件。

Codex 更新可能改变页面结构。我们在 Linux 客户端 26.1215.22330 的新聊天页核对了粉色玫瑰的浅色和深色效果。详见 [版本记录](./docs/releases/v1.12.0.md) 和 [平台说明](./docs/platforms.md)。

## 常见问题

### Codex 更新后壁纸消失了怎么办？

在 Windows 管理器中点 **启动 / 重新应用**。若仍无效，保存工作、退出托盘和 Codex，再用新版 Setup 覆盖安装。[反馈问题](https://github.com/CCDawn/Codex-Dynamic-Skin/issues)时请附上系统、Codex 和管理器的版本，并隐去截图里的会话和账号信息。

### Windows 视频解码失败怎么办？

先换一张静态图片检查壁纸能否显示。若视频日志出现 `mediaErrorCode: 3`，使用源码的用户可完全退出 Codex 后，从仓库根目录运行下列命令，临时测试软件解码。

```powershell
powershell.exe -NoProfile -File .\windows\scripts\start-dream-skin.ps1 -SoftwareVideoDecode
```

此参数只影响本次新启动的进程，保留 GPU 合成，可能增加 CPU 占用。安装版管理器没有这个开关。

### 怎么恢复官方外观？

Windows 点 **恢复官方外观**，macOS 使用 Studio 的恢复入口，Linux 运行 `dreamskin restore`（菜单 `7`）。先保存工作，恢复时可能重启 Codex。

## 从源码运行与构建

### Windows 脚本入口

```powershell
powershell.exe -ExecutionPolicy Bypass -File .\windows\scripts\install-dream-skin.ps1
powershell.exe -ExecutionPolicy Bypass -File .\windows\scripts\start-dream-skin.ps1
```

### Linux 脚本入口

```bash
bash linux/scripts/install-dream-skin-linux.sh
bash linux/scripts/dreamskin.sh
```

### 构建单文件 EXE

需要 .NET 8 SDK 和 Node.js 22+：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\app\build-manager.ps1
```

输出位于 `windows/dist/`。构建会运行 Windows 回归测试、发布自包含 `win-x64` EXE，并执行发布后自检。这个单文件管理器仅供开发者本地构建；Release 只分发 Setup 安装包。

### 测试

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\tests\run-tests.ps1
```

```bash
bash macos/tests/run-tests.sh
```

```bash
bash linux/tests/run-tests.sh
```

## 文档

- [Windows 安装与更新](./docs/install-windows.md) · [Windows 使用说明](./windows/README.md)
- [macOS 安装与更新](./docs/install-macos.md) · [macOS 使用说明](./macos/README.md)
- [Linux 安装与更新](./docs/install-linux.md)
- [平台与路径对照](./docs/platforms.md)
- [效果展厅](./docs/showcase.md)
- [参考生图提示词](./docs/reference-background-prompt-guide.md)
- [概念图提示词](./docs/background-generation-prompts.md)
- [项目记录](./docs/PROJECT.md)

## 相关项目

- [briefbound-skills](https://github.com/CCDawn/briefbound-skills) — Briefbound Agent Skills
- [Vibelution](https://github.com/CCDawn/Vibelution) — 动态视觉/动效项目
- [harmony-codex](https://github.com/CCDawn/harmony-codex) — 鸿蒙手机远程操作 Codex Desktop
- [pc-touchpad](https://github.com/CCDawn/pc-touchpad) — 鸿蒙手机变 Windows 触控板

## 赞助商

<p align="center">
  <a href="https://passion8.cc/register?aff=TuPe">
    <img src="docs/images/sponsor-passion8.png" alt="Passion8" height="64">
  </a>
</p>

感谢 [passion8.cc](https://passion8.cc/register?aff=TuPe) 赞助本项目。换肤与 API 配置互相独立，本项目不会自动改写模型供应商设置。

## 反馈与贡献

- 公告、主题分享与使用交流：[GitHub Discussions](https://github.com/CCDawn/Codex-Dynamic-Skin/discussions)。
- 首个版本公告：[Codex 动态壁纸 v1.0.0 正式发布](https://github.com/CCDawn/Codex-Dynamic-Skin/discussions/5)。
- 使用 [Bug / 功能 Issue 模板](./.github/ISSUE_TEMPLATE/) 提交问题。
- PR 请说明平台、复现或目标、验证命令与恢复测试。
- 贡献指南：[中文](./.github/CONTRIBUTING.md) · [English](./.github/CONTRIBUTING.en.md)

本仓库是 [Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin) 的增强派生版本，并保留完整上游历史。

## 许可与声明

[MIT License](./LICENSE)。非 OpenAI 官方产品；Codex 及相关商标归其权利人。随仓库预设与效果图中的人物/IP 素材仅作主题示意，公开再分发前请自行确认肖像、素材和商标权利。

---

如果 Codex 动态壁纸让你的工作空间更舒适，欢迎点一个 **Star**，也欢迎分享你的主题截图。
