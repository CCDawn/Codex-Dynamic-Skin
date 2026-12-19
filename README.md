<h1 align="center">Codex 动态壁纸</h1>

<p align="center">
  <strong>给 Codex 桌面端换上主题、静态壁纸和动态壁纸。</strong><br>
  保留原生侧栏、任务、项目选择器与输入框，不修改官方安装包。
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
  <img src="docs/images/wallpaper-demo.gif" alt="Codex 动态壁纸实拍演示（Wallpaper Engine「House on small island」场景壁纸）" width="100%">
</p>

<p align="center">
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest"><strong>下载 Windows 安装包</strong></a>
  ·
  <a href="#macos-安装">macOS 安装</a>
  ·
  <a href="#linux-安装">Linux 安装</a>
  ·
  <a href="./docs/showcase.md">查看效果展厅</a>
  ·
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/discussions">加入讨论</a>
  ·
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/issues">反馈问题</a>
</p>

> 非 OpenAI 官方产品。Codex 动态壁纸通过仅绑定 `127.0.0.1` 的本机 CDP 注入主题，不修改 WindowsApps、`.app`、`app.asar` 或官方代码签名。

## 目录

- [为什么用它](#为什么用它)
- [Windows：30 秒开始](#windows30-秒开始)
- [macOS 安装](#macos-安装)
- [Linux 安装](#linux-安装)
- [功能对照](#功能对照)
- [真实效果](#真实效果)
- [工作原理](#工作原理)
- [安全边界](#安全边界)
- [从源码运行与构建](#从源码运行与构建)
- [常见问题](#常见问题)
- [文档](#文档)
- [相关项目](#相关项目)

## 为什么用它

- **原生 UI 保持可用**：不是把一张假界面贴满窗口；侧栏、聊天、任务和输入框仍可正常交互。
- **壁纸独占模式（默认）**：只透明化表面露出壁纸，配色、字体、布局 100% 保持 Codex 官方样式；想要完整主题皮肤可切换回 full 模式。未选择壁纸时不画任何示例图，界面保持官方原样。
- **Codex 内部动态壁纸**：Windows 支持本地 MP4/WebM 静音循环，并能自动搜索本机所有 Steam 库里的 Wallpaper Engine 工坊目录（视频与 Scene 场景一键导入），不是修改桌面壁纸。
- **社区主题生态**：导入主题 ZIP（manifest + 本机 Safe CSS 校验），托盘内置主题库 Gallery 与在线 Studio 入口；主题 CSS 只作用于注册部件，不能执行任意命令。
- **紧跟 Codex 更新**：v1.6.0 采用选择器合同引擎（`selectors.json` 三重兜底），已适配到 2026 年 12 月版 Codex——Windows 实测 26.1103 / 26.1106 / 26.1120，Linux 实测 26.1212 / 26.1215（v1.10.1）；Windows 26.1215 首页另补测了标题栏胶囊与面板透明度。CSP 回环放行、直连视频流、无下划线 CSS Module 类名等断点全部打通。
- **一键式 Windows 管理器**：浏览、搜索、预览和切换壁纸，调整壁纸浓度与面板透明度，暂停或恢复官方外观；界面按 DPI 自适应缩放。
- **面板透明度**：界面卡片与面板（输入框、会话卡片、横幅、左侧栏、右侧停靠面板与标题栏胶囊按钮）可单独调节磨玻璃透明度，背景与卡片分开调。
- **图片变主题**：导入喜欢的 PNG、JPEG 或 WebP，自动适配全窗背景与内容可读性。
- **可恢复、可审计**：不改官方二进制；随时停止注入并恢复 Codex 官方外观。
- **Windows + macOS + Linux**：Windows 提供中英文安装向导（内置运行时），macOS 提供菜单栏 Studio 与 DMG 安装包，Linux 提供 `.deb` 安装包与便携 tarball，装好后通过终端菜单 `dreamskin` 操作（暂无图形管理器）。

## Windows：30 秒开始

1. 先从 Microsoft Store 安装官方 ChatGPT / Codex 桌面应用，至少启动一次后退出。
2. 从 [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest) 下载最新的 `CodexDreamSkin-Setup-vX.Y.Z.exe`。
3. 双击安装（请先退出 Codex）。向导支持简体中文和英文，按当前用户安装（LocalAppData），无需管理员权限；安装包内置 Node.js 运行时，可选开机自启。
4. 安装完成后从开始菜单「Codex 动态壁纸」启动，系统托盘会出现主题图标，用它切换壁纸、导入主题 ZIP、暂停或恢复官方外观。

> 首次启用会使用独立的受管 CDP 配置启动 Codex，需要在 Codex 中重新登录一次，之后保持登录。

> 当前发布版尚未进行代码签名，Windows 可能显示“未知发布者”。请只从本仓库的 [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases) 下载，并使用同页 [`SHA256SUMS.txt`](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest/download/SHA256SUMS.txt) 核对。遇到 SmartScreen 提示时点「更多信息 → 仍要运行」，不要关闭 Defender 或 SmartScreen。更新是覆盖安装：先退出托盘并关闭 Codex，再运行新的 Setup。完整步骤见 [Windows 安装与更新](./docs/install-windows.md)。

### 壁纸透出与面板透明度

在 Windows 管理器里，选中壁纸并点击 **调整画面**，预览框会按 Codex 窗口比例展开。默认的 **填满窗口** 模式支持拖动画面和 100%–300% 缩放。选择 **完整显示** 可以保留整个画面，比例不同时会留边。点击 **应用到 Codex** 保存这张壁纸的构图，或按 Esc 放弃修改。

管理器右侧有两个独立的滑杆，一个管背景，一个管卡片：

- **壁纸浓度**：只管背景，也就是壁纸画面本身的浓淡。`100%` 显示原始壁纸/视频画面；数值越低，壁纸越淡、越接近 Codex 原生底色，适合文字看不清的高对比背景。
- **面板透明度**：只管界面上的卡片与面板——输入框、会话里的卡片（用户消息、改动摘要等）、提示横幅、左侧栏、右侧停靠面板，以及标题栏右侧的胶囊按钮（如「续订」）。数值越低卡片越实，越高越透，`100%` 时完全透出壁纸；背景不受它影响。

<p align="center">
  <img src="docs/images/screenshot-manager.png" alt="Windows 管理器：壁纸库（含 Wallpaper Engine 场景）、预览与壁纸浓度、面板透明度双滑杆" width="100%">
</p>

<p align="center">
  <img src="docs/images/slider-demo.gif" alt="实时调节演示：壁纸浓度从 100% 拖到 15% 再回调，面板透明度从 95% 拖到 10%，Codex 界面即时跟随变化" width="100%">
</p>

### 接入 Wallpaper Engine

已订阅 Wallpaper Engine？管理器支持**自动搜索本机 Wallpaper Engine 目录**，直接把你已下载的工坊壁纸搬进 Codex 窗口，无需手动指定 Steam 路径或复制文件。

**自动搜索 Wallpaper Engine 目录**

- 自动查找默认安装路径（`C:\Program Files (x86)\Steam`、`C:\Program Files\Steam`）以及 Windows 注册表（`HKCU:\Software\Valve\Steam`）中的 Steam 目录。
- 自动解析 `steamapps\libraryfolders.vdf`，跨盘符发现所有额外 Steam 库——壁纸装在 D 盘、E 盘等自定义库里也能直接扫到。
- 逐库扫描 `steamapps\workshop\content\431960`，按各项目的 `project.json` 识别兼容的 MP4/WebM 视频和 `scene.pkg` 场景壁纸（自动跳过符号链接与暂不支持的 Web 壁纸）；应用场景壁纸时也会自动定位同库下的 `steamapps\common\wallpaper_engine\assets`。

**前提条件**

- Windows 管理器（通过 Setup 安装包安装）。
- Steam 与 Wallpaper Engine 已安装，并已在创意工坊订阅并下载壁纸。
- 想用 Scene 场景壁纸时：Wallpaper Engine 需保持安装（管理器只读取其 assets 目录，不要求它正在运行），并按下文说明手动放置场景渲染器 SceneViewer.exe。

**操作步骤**

1. 打开管理器，点击左侧「Wallpaper Engine」按钮。
2. 在弹出的「Wallpaper Engine 本地壁纸」窗口中，列表会自动展示上述扫描到的全部兼容壁纸（每个工坊项目只出现一次，支持视频和 Scene 场景）；选中要导入的壁纸，点击「导入到主页」。
3. 回到主页，点击对应卡片即可应用，来源标签显示「Wallpaper Engine · 动态壁纸 / 场景壁纸」。
4. 没有看到壁纸？弹窗提示「未找到兼容的视频或 Scene 场景」时，请先在 Wallpaper Engine 中完成订阅和下载；取消订阅或文件被删除的壁纸会在刷新时自动从主页消失。

**视频与场景如何播放**

- **视频（`type: video`）**：直接引用工坊目录里的 MP4/WebM 原文件，不复制、不修改，静音循环播放；超过 1080p 的视频首次应用时用 Windows 自带的转码器在本地转出 1080p 流畅代理，缓存到 `%LOCALAPPDATA%\CodexDreamSkin\media-cache\`，转码失败则回退原视频。单个视频上限 128MB。
- **场景（`type: scene`）**由独立渲染器 SceneViewer.exe 在本机渲染。管理器从 `scene.pkg` 的场景元数据读取画布宽高，让竖屏、方形和超宽壁纸都能保留原始构图。视频流通过带随机令牌的 `127.0.0.1` 地址送入 Codex。应用失败时会尝试使用该场景的静态预览图。

两条路径都只发生在本机，全部走 `127.0.0.1`：

```text
Wallpaper Engine 工坊项目（steamapps\workshop\content\431960，只读引用）
          ↓
   type: video                          type: scene
   直接引用工坊视频原文件                SceneViewer.exe 本机无头渲染
   （超 1080p 生成本地 1080p 代理）      （按场景画幅 · 15fps）
          ↓                                    ↓
  512KB 分块经 127.0.0.1 CDP        127.0.0.1 回环流（每次启动随机令牌）
          ↓                                    ↓
          └─────────→ Codex renderer 背景层 ←──┘
```

**手动放置 SceneViewer.exe**

SceneViewer 是 GPL-3.0 的独立组件，不随本项目安装包分发，管理器也不会自动下载，需要自行获取该 exe（请随附其 GPL-3.0 许可证与源码信息）。拿到后放到这个完整路径：

```text
%LOCALAPPDATA%\CodexDreamSkin\scene-runtime\SceneViewer.exe
```

管理器按以下顺序查找：环境变量 `CODEX_DREAM_SKIN_SCENE_VIEWER` 指定的路径 → 上述 `scene-runtime` 目录 → 管理器 exe 同目录的 `scene-runtime\`。三处都没有时，应用场景壁纸会报错并提示放入 `scene-runtime` 目录。

**边界与限制**

- 仅 Windows 提供，macOS 没有此入口。
- Web 壁纸与项目脚本不会执行；无声音、无播放列表。
- 视频上限为 128 MB。场景以 15 fps 渲染，横屏最大 1280×720，竖屏最大 720×1280。缺少可识别画布尺寸的场景沿用 v1.8.8 的 1280×720。
- 场景兼容性仍在持续验证；远程桌面会话中视频壁纸降级为单帧画面。
- 暂停皮肤或恢复官方外观会停止场景渲染器；重新启动管理器时会自动恢复当前场景。

## macOS 安装

从 [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest) 下载最新的 `CodexDreamSkin-vX.Y.Z.dmg`（同页 `SHA256SUMS.txt` 可选核对）。系统要求 macOS 13 Ventura 或更新版本。

1. 先安装官方 ChatGPT / Codex 桌面应用，至少启动一次后退出。
2. 双击 DMG，把 **Codex Dynamic Skin.app** 拖到 **Applications（应用程序）**。
3. 第一次打开时，如果 macOS 提示应用来自无法验证的开发者，在提示框点「完成」，再到 **系统设置 → 隐私与安全性** 的“安全性”区域点「仍要打开」，输入登录密码确认。
4. 应用启动后会在用户目录部署或升级主题引擎；若 Codex 正在运行，按提示先退出，再从菜单选择“安装 / 升级引擎”。完成后菜单栏右上角会出现 Dream Skin 图标，用它导入、保存和切换图片主题。

主题与图片保存在 `~/Library/Application Support/CodexDreamSkinStudio`，引擎位于 `~/.codex/codex-dream-skin-studio`。

开发者和高级用户仍可在仓库的 [`macos/`](./macos/) 目录双击 `Install Codex Dynamic Skin.command`，或在终端执行 `cd macos && ./scripts/install-dream-skin-macos.sh` 从源码安装。完整说明见 [macOS 安装与更新](./docs/install-macos.md) 与 [`macos/README.md`](./macos/README.md)。

## Linux 安装

从 [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest) 下载 `codex-dream-skin_<version>_amd64.deb` 或 `CodexDreamSkin-v<version>-linux-amd64.tar.gz`，然后在终端执行（二者任选其一）：

```bash
sudo apt install ./codex-dream-skin_<version>_amd64.deb
# 或（无需 root）
tar xzf CodexDreamSkin-v<version>-linux-amd64.tar.gz
cd codex-dream-skin && ./install.sh
```

安装后从桌面应用菜单打开 Dream Skin，或在终端运行 `dreamskin` 进入交互菜单。
安装、更新与卸载的完整说明见 [`docs/install-linux.md`](./docs/install-linux.md)。
Linux 支持来自上游 PR #410，当前通过终端菜单驱动（暂无图形托盘）。

## 功能对照

| 功能 | Windows | macOS | Linux |
|---|:---:|:---:|:---:|
| PNG / JPEG / WebP 图片主题 | ✅ | ✅ | ✅ |
| MP4 / WebM 动态壁纸 | ✅ | — | — |
| Wallpaper Engine 目录自动搜索与视频/场景接入 | ✅ | — | — |
| 社区主题 ZIP（Safe CSS 校验） | ✅ | ✅ | ✅ |
| 中英双语托盘 / 界面 | ✅ | ✅ | — 终端菜单（菜单文案固定中文；操作提示随 `DREAMSKIN_LANG`/locale 中英切换，默认英文；部分输出固定英文） |
| 图形化主题管理 | ✅ 安装包（Setup） | ✅ 菜单栏 Studio | — 终端菜单代替 |
| 壁纸库搜索与预览 | ✅ | ✅ | — |
| 保存与切换主题 | ✅ | ✅ | ✅ |
| 壁纸独占模式（界面 100% 官方） | ✅ 默认 | ✅ 默认 | ✅ 默认 |
| 壁纸透出度 | ✅ | — | — |
| 面板透明度（界面磨玻璃） | ✅ | — | — |
| 暂停注入 / 恢复官方外观 | ✅ | ✅ | ✅ |
| 内置动效背景（aurora / starfield） | — | — | ✅ 菜单开启 |
| 修改官方应用文件 | **不会** | **不会** | **不会** |

## 真实效果

| Windows / 通用主题 | macOS 暗色主题 |
|---|---|
| ![Codex 动态壁纸 Gothic Void Crusade 完整主题（v1.10.1 实拍）](docs/images/screenshot-gothic-void-crusade.png) | ![Codex 动态壁纸 macOS 暗色主题](docs/images/screenshot-macos-home.png) |

更多实机截图、人物预设与八种概念方向见 [`docs/showcase.md`](./docs/showcase.md)。

## 工作原理

```text
本地壁纸 / 主题配置
          ↓
Codex 动态壁纸本地主题仓库
          ↓
127.0.0.1 回环 CDP
          ↓
Codex renderer 中的独立背景层
          ↓
原生侧栏、任务与输入框继续交互
```

Windows 视频会分块传入 renderer 并组装为 Blob URL；切换、暂停或清理时会释放播放器与 Blob。页面隐藏后自动暂停视频，避免无意义播放。

主题与 DOM 的对接由 `selectors.json` 选择器合同驱动：每个部件带多重兜底选择器，官方 Codex 改版后通常只需更新合同数据即可恢复兼容，不必改渲染器代码。

## 安全边界

- CDP 只绑定 `127.0.0.1`，不会对局域网开放调试端口。
- 不修改 WindowsApps、`.app`、`app.asar` 或官方签名。
- 不读取或改写 API Key、Base URL、模型供应商或 Codex 聊天内容。
- 主题运行期间不要运行来路不明的本机程序；本机恶意进程可能尝试访问调试端口。
- Codex 官方更新可能改变 DOM。若主题失效，请先使用管理器「启动 / 重新应用」，再查看 [Issues](https://github.com/CCDawn/Codex-Dynamic-Skin/issues)。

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

## 常见问题

<details>
<summary><strong>2026 年 11 月 Codex 更新（26.1103 / 26.1106）后壁纸或主题失效了？</strong></summary>

升级到 [v1.8.0](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest) 或更新版本即可：安装包可直接覆盖安装，已保存的主题、图片与视频壁纸全部保留。升级后在托盘或管理器点一次「启动 / 重新应用」即可恢复，无需重装 Codex。
</details>

<details>
<summary><strong>2026 年 9 月 Codex 更新后皮肤失效了？</strong></summary>

v1.1.0 及更早版本依赖旧版 DOM 选择器，在 Codex 26.915 上会失效。升级到 v1.6.0 或更新版本（安装包可直接覆盖安装，已保存的主题和图片会保留）即可恢复。
</details>

<details>
<summary><strong>如何更新到新版本？</strong></summary>

从 [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases) 下载新的 `CodexDreamSkin-Setup-vX.Y.Z.exe`，先退出托盘并关闭 Codex，再运行安装器覆盖安装。活动主题、已保存主题、图片和配置都会保留。托盘里的「检查更新」只在点击时访问 GitHub Releases，不会后台下载或静默替换安装包。
</details>

<details>
<summary><strong>这是 Wallpaper Engine 的替代品吗？</strong></summary>

不是。它只控制 Codex 应用内部的主题背景。Windows 管理器可以扫描并直接引用 Wallpaper Engine 已下载到本地的 `type: video` MP4/WebM 项目；超过 1080p 时会生成本地流畅代理。`type: scene` 的 `scene.pkg` 自 v1.8.0 起由管理器一键拉起本机渲染与回环流播放（GPL-3.0 渲染器 SceneViewer 为独立组件，不随安装包分发，首次使用前请自行把 `SceneViewer.exe` 放到 `%LOCALAPPDATA%\CodexDreamSkin\scene-runtime\`，详见[平台对照](./docs/platforms.md)与[接入 Wallpaper Engine](#接入-wallpaper-engine)）；Web 壁纸和项目脚本仍不会执行。
</details>

<details>
<summary><strong>为什么 Codex 更新后主题可能失效？</strong></summary>

动态壁纸引擎依赖 Codex 的 renderer DOM 和本机 CDP。官方更新可能调整结构；通常点击「启动 / 重新应用」即可恢复，兼容性修复会持续发布在本仓库。
</details>

<details>
<summary><strong>能否恢复完全原生的 Codex？</strong></summary>

可以。Windows 管理器提供「恢复官方外观」，macOS Studio 也提供卸载/恢复入口，Linux 在终端运行 `dreamskin restore`（菜单 7）即可恢复官方外观并以普通方式重启 Codex。项目不会修改官方应用包。
</details>

<details>
<summary><strong>壁纸文件会上传吗？</strong></summary>

不会。壁纸与主题保存在本机，注入只通过本机回环连接完成。
</details>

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
