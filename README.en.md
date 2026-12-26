<h1 align="center">Codex Dynamic Wallpaper</h1>

<p align="center">
  <strong>Use your favorite image or video as the background in Codex.</strong><br>
  Keep the native sidebar and composer. Restore the original look at any time.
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
  <img src="docs/images/wallpaper-demo.gif" alt="Codex for Windows switching from light to dark mode with the same live wallpaper" width="752">
</p>

<p align="center">
  <a href="https://github.com/CCDawn/Codex-Dynamic-Skin/releases/latest"><strong>Download</strong></a> ·
  <a href="#windows-installation">Windows</a> · <a href="#macos-installation">macOS</a> · <a href="#linux-installation">Linux</a><br>
  <a href="./docs/showcase.en.md">8 Windows themes</a> · <a href="#performance-modes">Performance modes</a> · <a href="#use-wallpaper-engine-wallpapers">Wallpaper Engine</a> ·
  <a href="#faq">FAQ</a>
</p>

## Choose your platform

All three platforms support PNG, JPEG, and WebP images. You can import theme ZIPs with Safe CSS validation, save and switch themes, and restore the original Codex appearance.

| Platform | Controls | Live wallpapers |
|---|---|---|
| [Windows](#windows-installation) | Desktop manager and tray | MP4, WebM, Wallpaper Engine videos and scenes |
| [macOS 13+](#macos-installation) | Menu bar Studio | Still images only |
| [Linux amd64](#linux-installation) | `dreamskin` terminal menu | Built-in aurora and starfield |

**Version note** · The recording shows a Windows development build. Starting with v1.11.0, Windows and Linux have three performance modes. Linux also has an image visibility control. Choose an asset from the [release](https://github.com/CCDawn/Codex-Dynamic-Skin/releases) you want and check it against that release’s `SHA256SUMS.txt`.

## Windows installation

1. Install the official Codex desktop app from the Microsoft Store. Open it once, save your work, and quit Codex completely.
2. Download and run `CodexDreamSkin-Setup-vX.Y.Z.exe`. Setup includes Node.js and installs for the current user without administrator privileges.
3. Open **Codex 动态壁纸** (Codex Dynamic Wallpaper) from the Start menu. Choose **Add wallpaper**, select an image, MP4, or WebM file, then click **Apply to Codex**. Local videos work without Wallpaper Engine.

The first launch uses a separate Codex profile, so you may need to sign in again. If Windows shows “Unknown publisher,” verify the download source and checksum before proceeding. See the [Windows installation guide](./docs/install-windows.md).

### Adjust framing and text contrast

<p align="center">
  <a href="docs/images/screenshot-manager.png"><img src="docs/images/screenshot-manager.png" alt="Windows manager with the wallpaper library on the left and preview, visibility, and transparency sliders on the right" width="840"></a><br>
  <sub>Click for full size. This screenshot shows the two sliders before performance modes were added.</sub>
</p>

- **Subject cropped out?** Choose **Adjust framing**. In **Fill window**, drag to reposition and zoom from 100% to 300%. **Fit entire wallpaper** keeps the whole image visible and may leave margins. Click **Apply to Codex** to save or press Esc to cancel.
- **Background too busy?** Lower **Wallpaper visibility** to blend the image into the light or dark Codex background.
- **Text hard to read?** Lower **Panel transparency** to make the composer, sidebar, and message cards more opaque while keeping the wallpaper vivid.

## macOS installation

Open the official Codex app once and quit it. Open `CodexDreamSkin-vX.Y.Z.dmg` and drag **Codex Dynamic Skin.app** to **Applications**. Launch it and follow the prompts to install or update the engine. Use Studio in the menu bar to import images, save themes, and switch between them. See the [macOS installation guide](./docs/install-macos.md).

## Linux installation

Open the official Codex app once and quit it. Linux requires Node.js 22 or later. Install `codex-dream-skin_X.Y.Z_amd64.deb` with apt, or extract `CodexDreamSkin-vX.Y.Z-linux-amd64.tar.gz` and run `./install.sh` inside `codex-dream-skin` for a user installation without root access.

Run `dreamskin` to open the terminal menu. The first launch starts with a blank background. Press `5` to choose a preset and `1` to start. Press `W` to adjust image visibility for the current theme. See the [Linux installation guide](./docs/install-linux.md).

## Performance modes

Use **Performance mode** in the Windows manager or press `P` in the Linux menu. Choose **Smooth** for fast motion, **Balanced** for everyday use, or **Saver** on battery. All modes preserve colors, frosted panels, and playback speed. Fast motion may look less fluid at lower frame rates.

| Mode | Windows video | Linux aurora and starfield |
|---|---|---|
| Smooth (default) | Standard playback | Continuous updates |
| Balanced | Target 30 fps | About 30 steps/s |
| Saver | Target 24 fps | About 24 steps/s |

- **Windows video** · For local and Workshop videos above the target frame rate, the manager tries to create a lower-frame-rate copy locally. This can take time on first use. If frame rate detection or conversion fails, playback may keep the original frame rate. Starting with v1.12.0, scenes target 30, 24, and 15 fps in Smooth, Balanced, and Saver modes. The v1.11.0 release stayed at 15 fps.
- **Release delay** · File playback pauses as soon as Codex reports the page as hidden or wallpaper visibility reaches 0%. The player releases the decoder after 30 seconds in Smooth, 15 in Balanced, or 8 in Saver. Reloading at the saved position may briefly delay playback.

## Use Wallpaper Engine wallpapers

On Windows, subscribe to a Workshop item in Steam and let it finish downloading. Open **Wallpaper Engine** in the manager, choose an item, click **Import**, then click its card in the library to apply it. The manager searches your Steam libraries automatically. If the list is empty, check the download and item type.

- **Video** · The manager references the original MP4 or WebM and loops it silently. The file limit is 128 MB. For videos above 1080p, the manager tries to create a local copy scaled to fit 1080p. Remote Desktop sessions show a still frame.
- **Scene** · `scene.pkg` requires local Wallpaper Engine assets and a separate SceneViewer installation. Streams support up to 1280×720 in landscape or 720×1280 in portrait. If a scene fails to start, the manager may show its Workshop preview instead.
- **Web and scripts** · The manager skips web wallpapers and does not execute project scripts.

<details>
<summary>Install the SceneViewer renderer</summary>

SceneViewer is a separate GPL-3.0 component. Setup does not bundle it and the manager does not download it. Keep Wallpaper Engine installed and place the executable here.

```text
%LOCALAPPDATA%\CodexDreamSkin\scene-runtime\SceneViewer.exe
```

You can also set `CODEX_DREAM_SKIN_SCENE_VIEWER` to the full executable path. The manager checks that path first. See the [Windows guide](./windows/README.en.md).

</details>

## How it works and security boundaries

The theme engine connects over CDP on the loopback address `127.0.0.1` and adds a background layer inside the Codex window. Official app files stay intact. Wallpapers and themes stay on your device. Other local processes may be able to access the debugging port while it is open. Avoid running untrusted software alongside the engine.

Codex updates can change the page structure. We checked Rose Whisper in light and dark modes on the new chat screen in Linux client 26.1215.22330. See the [release notes](./docs/releases/v1.12.0-en.md) and [platform details](./docs/platforms.md).

## FAQ

### What if the wallpaper disappears after a Codex update?

Click **Start / Reapply** in the Windows manager. If the wallpaper is still missing, save your work, quit the tray app and Codex, then run the newer Setup over your installation. When [reporting an issue](https://github.com/CCDawn/Codex-Dynamic-Skin/issues), include the OS, Codex, and manager versions. Remove chat and account details from screenshots.

### What if video decoding fails on Windows?

Try a still image first to check that the background layer works. If the video log shows `mediaErrorCode: 3` and you have the source code, quit Codex completely and run this command from the repository root to test software decoding.

```powershell
powershell.exe -NoProfile -File .\windows\scripts\start-dream-skin.ps1 -SoftwareVideoDecode
```

The flag applies only to the newly launched process. GPU compositing stays enabled and CPU usage may increase. The installed manager has no toggle for this flag.

### How do I restore the original appearance?

Choose **Restore Codex** on Windows, use the restore action in Studio on macOS, or run `dreamskin restore` on Linux (menu item `7`). Save your work first, as restoring may restart Codex.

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
