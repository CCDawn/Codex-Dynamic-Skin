<h1 align="center">Codex Dynamic Wallpaper</h1>

<p align="center">
  <strong>Themes, image wallpapers, and live wallpapers for the Codex desktop app.</strong><br>
  Keep the native sidebar, tasks, project picker, and composer. Never patch the official app package.
</p>

<p align="center">
  <a href="./README.md">中文</a> · <strong>English</strong>
</p>

<p align="center">
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/CCDawn/Codex-Dynamic-Skin?style=flat-square&color=f47f9c"></a>
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases"><img alt="Total downloads" src="https://img.shields.io/github/downloads/CCDawn/Codex-Dynamic-Skin/total?style=flat-square&color=ad6fe8"></a>
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/CCDawn/Codex-Dynamic-Skin/ci.yml?branch=main&style=flat-square&label=CI"></a>
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/CCDawn/Codex-Dynamic-Skin?style=flat-square"></a>
</p>

<p align="center">
  <img src="docs/images/wallpaper-demo.gif" alt="Codex Dynamic Wallpaper live demo (Wallpaper Engine scene wallpaper &quot;House on small island&quot;)" width="100%">
</p>

<p align="center">
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest"><strong>Download Windows Setup</strong></a>
  ·
  <a href="#macos-installation">Install on macOS</a>
  ·
  <a href="#linux-installation">Install on Linux</a>
  ·
  <a href="./docs/showcase.en.md">View showcase</a>
  ·
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/discussions">Join discussions</a>
  ·
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/issues">Report an issue</a>
</p>

> Unofficial and not affiliated with OpenAI. Codex Dynamic Wallpaper injects themes through loopback-only `127.0.0.1` CDP. It does not modify WindowsApps, `.app`, `app.asar`, or the official code signature.

## Contents

- [Why use it](#why-use-it)
- [Windows: start in 30 seconds](#windows-start-in-30-seconds)
- [macOS installation](#macos-installation)
- [Linux installation](#linux-installation)
- [Feature matrix](#feature-matrix)
- [Real results](#real-results)
- [How it works](#how-it-works)
- [Security boundaries](#security-boundaries)
- [Run from source and build](#run-from-source-and-build)
- [FAQ](#faq)
- [Documentation](#documentation)
- [Related projects](#related-projects)

## Why use it

- **The native UI stays interactive** — This is not a fake screenshot over the window. Sidebar, chat, tasks, and composer continue to work.
- **Wallpaper-only mode (default)** — Only surfaces are made transparent to show the wallpaper through; colors, fonts, and layout stay 100% official Codex. Switch back to full mode whenever you want the complete themed skin. When no wallpaper is selected, no sample artwork is drawn and the UI keeps its official look.
- **Live wallpapers inside Codex** — Windows supports muted, looping local MP4/WebM backgrounds and automatically discovers your Steam libraries to scan Wallpaper Engine Workshop directories (import video and Scene wallpapers in one click). It does not change your desktop wallpaper.
- **Community themes** — Import theme ZIPs (manifest + local Safe CSS validation); the tray includes Gallery and Online Studio entries. Theme CSS only affects registered parts and can never execute commands.
- **Tracks Codex updates** — v1.6.0 ships the selector-contract engine (`selectors.json` with triple fallbacks) and is adapted to the December 2026 Codex releases — verified on Windows with 26.1103 / 26.1106 / 26.1120 and on Linux with 26.1212 / 26.1215 (v1.10.1); on Windows 26.1215 the home screen was additionally checked for the titlebar capsules and panel transparency. The CSP loopback allowance, direct video streaming, and no-underline CSS Module class-name breakpoints are all cleared.
- **One Windows manager** — Browse, search, preview, and switch wallpapers; adjust wallpaper reveal and panel transparency; pause the skin or restore the stock appearance. The UI scales with your DPI.
- **Panel transparency** — Frosted-glass transparency for the UI's cards and panels (composer, conversation cards, banners, sidebar, dock, and the titlebar capsule buttons such as **续订**) is independently adjustable, so cards and background can be tuned separately.
- **Turn images into themes** — Import PNG, JPEG, or WebP artwork and keep full-window composition readable.
- **Reversible and auditable** — No official binary patching. Stop injection and return to the stock Codex appearance at any time.
- **Windows, macOS, and Linux** — Windows ships a localized Setup installer (runtime bundled); macOS ships a menu-bar Studio and a DMG installer; Linux ships a `.deb` package and a portable tarball, managed through the `dreamskin` terminal menu after install (no graphical manager yet).

## Windows: start in 30 seconds

1. Install the official ChatGPT / Codex desktop app from the Microsoft Store first, launch it once, and quit it.
2. Download the latest `CodexDreamSkin-Setup-vX.Y.Z.exe` from [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest).
3. Run the installer (quit Codex first). The wizard speaks Simplified Chinese and English; it installs per user into LocalAppData, needs no administrator rights, bundles the Node.js runtime, and offers optional launch-at-sign-in.
4. After installation, start **Codex 动态壁纸** from the Start Menu. The system-tray icon lets you switch wallpapers, import theme ZIPs, and pause or restore the stock appearance.

> The first start launches Codex with a separate managed CDP profile; sign in to Codex once, and the login is retained afterwards.

> Releases are currently unsigned, so Windows may show an unknown-publisher prompt. Download only from this repository's [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases) page and verify against the [`SHA256SUMS.txt`](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest/download/SHA256SUMS.txt) on the same page. If SmartScreen appears, choose **更多信息 → 仍要运行** (More info → Run anyway); do not disable Defender or SmartScreen. Updates are in-place: exit the tray app, close Codex, and run the new Setup. See [Windows install and update](./docs/install-windows.md) for the full steps.

### Wallpaper reveal and panel transparency

In the Windows manager, select a wallpaper and choose **调整画面** (Adjust picture) to expand its preview to the aspect ratio of your Codex window. The default **填满窗口** mode fills the window and lets you drag and zoom from 100% to 300%. Choose **完整显示** to keep the entire frame, with margins when needed. **应用到 Codex** applies and saves this wallpaper’s framing. Esc discards the draft.

The manager provides two independent sliders on the right — one for the background, one for the cards:

- **Wallpaper reveal** controls only the background: how strong the wallpaper itself is. `100%` shows the original wallpaper/video; lower values fade it toward Codex's native base color, which suits high-contrast backgrounds where text is hard to read.
- **Panel transparency** controls only the cards and panels in the UI — the composer, conversation cards (user messages, change summaries, and so on), prompt banners, the left sidebar, the right-side dock, and the titlebar capsule buttons (such as **续订**). Lower values make them more solid, higher values more transparent; at `100%` they show the wallpaper through entirely. The background is not affected by it.

<p align="center">
  <img src="docs/images/screenshot-manager.png" alt="Windows manager: wallpaper library (with Wallpaper Engine scenes), preview, and the two sliders for wallpaper reveal and panel transparency" width="100%">
</p>

<p align="center">
  <img src="docs/images/slider-demo.gif" alt="Live adjustment demo: wallpaper reveal swept from 100% down to 15% and back, panel transparency from 95% to 10%, with the Codex UI following in real time" width="100%">
</p>

### Use Wallpaper Engine wallpapers

Already subscribed to Wallpaper Engine? The manager **automatically searches your local Wallpaper Engine directories** and brings your downloaded Workshop wallpapers straight into Codex — no need to pick Steam paths or copy files manually.

**Automatic Wallpaper Engine directory search**

- Automatically detects Steam from the default install paths (`C:\Program Files (x86)\Steam`, `C:\Program Files\Steam`) and the Windows registry (`HKCU:\Software\Valve\Steam`).
- Parses `steamapps\libraryfolders.vdf` to discover every additional Steam library across drives and partitions — custom libraries on `D:` or `E:` are found automatically.
- Scans `steamapps\workshop\content\431960` in each library, reads each item's `project.json`, and lists compatible MP4/WebM videos and `scene.pkg` scenes (skipping symbolic links and unsupported Web wallpapers). When applying a Scene wallpaper, it also locates `steamapps\common\wallpaper_engine\assets` automatically.

**Prerequisites**

- The Windows manager (installed via the Setup installer).
- Steam and Wallpaper Engine installed, with wallpapers subscribed and downloaded in the Steam Workshop.
- For Scene wallpapers: Wallpaper Engine must stay installed (the manager only reads its assets folder; it does not need to be running), and you must place the scene renderer SceneViewer.exe yourself as described below.

**Steps**

1. In the manager, click the **Wallpaper Engine** button on the left.
2. In the **Wallpaper Engine 本地壁纸** dialog that opens, every compatible wallpaper found across your Steam libraries is listed automatically (each Workshop item appears once, covering both video and Scene wallpapers). Pick the ones you want and click **导入到主页**.
3. Back on the home screen, click a wallpaper card to apply it. Its source label reads **Wallpaper Engine · 动态壁纸 / 场景壁纸**.
4. Nothing listed? When the dialog reports that no compatible video or Scene entry was found, subscribe and download wallpapers in Wallpaper Engine first. Items you unsubscribe or delete disappear from the home screen automatically on the next refresh.

**How videos and scenes play**

- **Video (`type: video`)**: the workshop MP4/WebM file is referenced in place — never copied or modified — and plays as a muted loop. Above 1080p, the first apply transcodes a smooth local 1080p proxy with Windows' built-in transcoder and caches it in `%LOCALAPPDATA%\CodexDreamSkin\media-cache\`; if transcoding fails, the original video is used. One video is capped at 128 MB.
- **Scene (`type: scene`)** projects render locally in the separate SceneViewer.exe process. The manager reads the canvas dimensions from the scene metadata in `scene.pkg` to preserve portrait, square and ultrawide compositions. Codex receives the stream over a token-protected loopback address on `127.0.0.1`. If the stream fails, the manager tries the scene's static preview.

Both paths stay entirely on your machine, over `127.0.0.1` only:

```text
Wallpaper Engine workshop items (steamapps\workshop\content\431960, read-only)
          ↓
   type: video                          type: scene
   workshop video referenced            SceneViewer.exe headless render
   in place (>1080p -> local proxy)     on your machine (scene aspect · 15 fps)
          ↓                                    ↓
  512 KB chunks over 127.0.0.1 CDP   127.0.0.1 loopback stream (random token)
          ↓                                    ↓
          └─────────→ Codex renderer background layer ←──┘
```

**Placing SceneViewer.exe manually**

SceneViewer is a separate GPL-3.0 component. It is not distributed with this project's installer, and the manager never downloads it automatically — obtain the exe yourself (keep its GPL-3.0 license and source information alongside) and put it at this full path:

```text
%LOCALAPPDATA%\CodexDreamSkin\scene-runtime\SceneViewer.exe
```

The manager looks it up in this order: the path in the `CODEX_DREAM_SKIN_SCENE_VIEWER` environment variable → the `scene-runtime` folder above → a `scene-runtime\` folder next to the manager exe. If none of the three exists, applying a scene wallpaper reports an error and asks you to place it in the `scene-runtime` folder.

**Boundaries and limits**

- Windows only; there is no such entry on macOS.
- Web wallpapers and project scripts are never executed; no audio, no playlists.
- Videos are capped at 128 MB. Scenes render at 15 fps, up to 1280×720 in landscape or 720×1280 in portrait. Scenes with unknown dimensions use the v1.8.8 default of 1280×720.
- Scene compatibility is still being verified; in remote-desktop sessions video wallpapers degrade to a single poster frame.
- Pausing the skin or restoring the stock appearance stops the scene renderer; restarting the manager restores the current scene automatically.

## macOS installation

Download the latest `CodexDreamSkin-vX.Y.Z.dmg` from [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest) (`SHA256SUMS.txt` on the same page is the optional checksum file). Requires macOS 13 Ventura or later.

1. Install the official ChatGPT / Codex desktop app first, launch it once, and quit it.
2. Open the DMG and drag **Codex Dynamic Skin.app** into **Applications**.
3. On first launch, if macOS says the app is from an unidentified developer, click Done in the dialog, then open **System Settings → Privacy & Security** and click **仍要打开** (Open Anyway) in the Security section; confirm with your login password.
4. The app deploys or upgrades the theme engine in your home folder. If Codex is running, quit it when prompted and choose “安装 / 升级引擎” from the menu. A Dream Skin icon then appears in the menu bar for importing, saving, and switching image themes.

Themes and images live in `~/Library/Application Support/CodexDreamSkinStudio`; the engine lives in `~/.codex/codex-dream-skin-studio`.

Developers can still install from source by double-clicking `Install Codex Dynamic Skin.command` in [`macos/`](./macos/) or running `cd macos && ./scripts/install-dream-skin-macos.sh`. See [macOS install and update](./docs/install-macos.md) and [`macos/README.md`](./macos/README.md) for the full guide.

## Linux installation

Download `codex-dream-skin_<version>_amd64.deb` or `CodexDreamSkin-v<version>-linux-amd64.tar.gz` from [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest), then run one of the following in a terminal:

```bash
sudo apt install ./codex-dream-skin_<version>_amd64.deb
# or (no root required)
tar xzf CodexDreamSkin-v<version>-linux-amd64.tar.gz
cd codex-dream-skin && ./install.sh
```

After installing, open Dream Skin from the desktop applications menu, or run
`dreamskin` for the interactive terminal menu. The full install, update, and
uninstall guide is [`docs/install-linux.md`](./docs/install-linux.md).
Linux support comes from upstream PR #410 and is currently driven by the
terminal menu (no graphical tray yet).

## Feature matrix

| Feature | Windows | macOS | Linux |
|---|:---:|:---:|:---:|
| PNG / JPEG / WebP image themes | ✅ | ✅ | ✅ |
| MP4 / WebM live wallpapers | ✅ | — | — |
| Wallpaper Engine auto-discovery (video & scene) | ✅ | — | — |
| Community theme ZIPs (Safe CSS) | ✅ | ✅ | ✅ |
| Bilingual tray / UI (EN / 中文) | ✅ | ✅ | — terminal menu (menu text is fixed Chinese; operation messages switch EN/中文 via `DREAMSKIN_LANG`/locale, English by default; some output is fixed English) |
| Graphical theme manager | ✅ Setup installer | ✅ Menu-bar Studio | — terminal menu instead |
| Wallpaper search and preview | ✅ | ✅ | — |
| Save and switch themes | ✅ | ✅ | ✅ |
| Wallpaper-only mode (100% official UI) | ✅ default | ✅ default | ✅ default |
| Wallpaper reveal slider | ✅ | — | — |
| Panel transparency (frosted-glass cards) | ✅ | — | — |
| Pause injection / restore stock appearance | ✅ | ✅ | ✅ |
| Built-in ambient effects (aurora / starfield) | — | — | ✅ opt-in via menu |
| Modifies official app files | **Never** | **Never** | **Never** |

## Real results

| Windows / shared theme | macOS dark theme |
|---|---|
| ![Codex 动态壁纸 Gothic Void Crusade full theme (captured on v1.10.1)](docs/images/screenshot-gothic-void-crusade.png) | ![Codex 动态壁纸 macOS dark theme](docs/images/screenshot-macos-home.png) |

See [`docs/showcase.en.md`](./docs/showcase.en.md) for more real screenshots, the character preset, and eight concept directions.

## How it works

```text
Local wallpaper / theme config
              ↓
Codex 动态壁纸 local theme store
              ↓
127.0.0.1 loopback CDP
              ↓
Independent background layer in the Codex renderer
              ↓
Native sidebar, tasks, and composer stay interactive
```

Windows videos are transferred to the renderer in chunks and assembled into a Blob URL. Players and blobs are released when switching, pausing, or cleaning up. Video pauses automatically while the page is hidden.

DOM integration is driven by the `selectors.json` selector contract: every part carries multiple fallback selectors, so an official Codex redesign usually only needs a contract-data update, not renderer changes.

## Security boundaries

- CDP binds only to `127.0.0.1`; it is not exposed to your LAN.
- The project does not modify WindowsApps, `.app`, `app.asar`, or official signatures.
- It does not read or rewrite API keys, base URLs, model providers, or Codex conversation content.
- Avoid running untrusted local programs while a debugging port is active; a malicious local process may attempt to access it.
- Official Codex updates can change the DOM. If a theme stops applying, try **启动 / 重新应用** and check [Issues](https://github.com/CCDawn/Codex-Dynamic-Skin/issues).

## Run from source and build

### Windows script entry points

```powershell
powershell.exe -ExecutionPolicy Bypass -File .\windows\scripts\install-dream-skin.ps1
powershell.exe -ExecutionPolicy Bypass -File .\windows\scripts\start-dream-skin.ps1
```

### Linux script entry points

```bash
bash linux/scripts/install-dream-skin-linux.sh
bash linux/scripts/dreamskin.sh
```

### Build the single-file EXE

Requires the .NET 8 SDK and Node.js 22+:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\app\build-manager.ps1
```

Output is written to `windows/dist/`. The build runs the Windows regression suite, publishes a self-contained `win-x64` EXE, and executes a post-publish self-test. This single-file manager is a local developer build; Releases only distribute the Setup installer.

### Tests

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\tests\run-tests.ps1
```

```bash
bash macos/tests/run-tests.sh
```

```bash
bash linux/tests/run-tests.sh
```

## FAQ

<details>
<summary><strong>The skin broke after the November 2026 Codex update (26.1103 / 26.1106).</strong></summary>

Upgrade to v1.8.0 or newer. The Setup installer upgrades in place and keeps all saved themes. After upgrading, click **启动 / 重新应用** in the tray or manager to restore the skin — no need to reinstall Codex.
</details>

<details>
<summary><strong>The skin broke after the September 2026 Codex update.</strong></summary>

v1.1.0 and earlier relied on legacy DOM selectors and fail on Codex 26.915. Upgrade to v1.6.0 or newer (the Setup installer upgrades in place; saved themes and images are kept) to restore the skin.
</details>

<details>
<summary><strong>How do I update to a new version?</strong></summary>

Download the new `CodexDreamSkin-Setup-vX.Y.Z.exe` from [Releases](https://github.com/CCDawn/Codex-Dynamic-Skin/releases), exit the tray app, close Codex, and run the installer over the existing install. The active theme, saved themes, images, and settings are kept. The tray's “检查更新” entry only contacts GitHub Releases when you click it; it never downloads or replaces installers in the background.
</details>

<details>
<summary><strong>Is this a Wallpaper Engine replacement?</strong></summary>

No. It controls only the theme background inside Codex. The Windows manager can scan and directly reference Wallpaper Engine `type: video` MP4/WebM projects already downloaded locally, and generates a smooth local proxy above 1080p. As of v1.8.0, `type: scene` `scene.pkg` streams are launched and served by the manager with one click (the GPL-3.0 SceneViewer renderer stays a separate component: it is not bundled with the installer, so place `SceneViewer.exe` in `%LOCALAPPDATA%\CodexDreamSkin\scene-runtime\` yourself before first use — see the [platform guide](./docs/platforms.md) and [Use Wallpaper Engine wallpapers](#use-wallpaper-engine-wallpapers)). Web wallpapers and project scripts are never executed.
</details>

<details>
<summary><strong>Why can an official Codex update break a theme?</strong></summary>

The wallpaper engine depends on the Codex renderer DOM and local CDP. Official updates can move those structures. **启动 / 重新应用** often fixes it; compatibility patches are published in this repository.
</details>

<details>
<summary><strong>Can I return to completely stock Codex?</strong></summary>

Yes. The Windows manager provides **恢复官方外观**, the macOS Studio includes uninstall/restore actions, and on Linux running `dreamskin restore` (menu item 7) in a terminal restores the official appearance and restarts Codex normally. No official application package is patched.
</details>

<details>
<summary><strong>Are wallpaper files uploaded?</strong></summary>

No. Wallpapers and themes stay local, and injection uses only a loopback connection on your machine.
</details>

## Documentation

- [Windows install and update](./docs/install-windows.md) · [Windows guide](./windows/README.en.md)
- [macOS install and update](./docs/install-macos.md) · [macOS guide](./macos/README.md)
- [Linux install and update](./docs/install-linux.md)
- [Platform and path map](./docs/platforms.md)
- [Showcase](./docs/showcase.en.md)
- [Reference image-generation prompts](./docs/reference-background-prompt-guide.en.md)
- [Concept prompt breakdown](./docs/background-generation-prompts.md)
- [Project notes](./docs/PROJECT.md)

## Related projects

- [briefbound-skills](https://github.com/CCDawn/briefbound-skills) — Briefbound Agent Skills
- [Vibelution](https://github.com/CCDawn/Vibelution) — motion/visual project
- [harmony-codex](https://github.com/CCDawn/harmony-codex) — operate Codex Desktop from a HarmonyOS phone
- [pc-touchpad](https://github.com/CCDawn/pc-touchpad) — HarmonyOS phone as a Windows touchpad

## Sponsor

<p align="center">
  <a href="https://passion8.cc/register?aff=TuPe">
    <img src="docs/images/sponsor-passion8.png" alt="Passion8" height="64">
  </a>
</p>

Thanks to [passion8.cc](https://passion8.cc/register?aff=TuPe) for sponsoring this project. Theme installation and API configuration remain separate; this project never rewrites model-provider settings.

## Feedback and contributions

- Announcements, theme sharing, and community help: [GitHub Discussions](https://github.com/CCDawn/Codex-Dynamic-Skin/discussions).
- Launch announcement: [Codex 动态壁纸 v1.0.0 is now available](https://github.com/CCDawn/Codex-Dynamic-Skin/discussions/5).
- Use the [Bug / Feature issue templates](./.github/ISSUE_TEMPLATE/).
- PRs should include the platform, reproduction or goal, validation command, and restore test.
- Contribution guide: [中文](./.github/CONTRIBUTING.md) · [English](./.github/CONTRIBUTING.en.md)

This repository is an enhanced derivative of [Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin) and preserves the full upstream history.

## License and trademark notice

[MIT License](./LICENSE). Not affiliated with OpenAI. Codex and related trademarks belong to their respective owners. Character/IP assets in presets and previews are examples only; confirm likeness, asset, and trademark rights before redistribution.

---

If Codex Dynamic Wallpaper makes Codex feel more like your own workspace, consider leaving a **Star** and sharing a screenshot of your theme.
