import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { normalizeWallpaperFraming, readPerformanceMode, readThemeTransparency, themePreferencesPath } from "../assets/theme-preferences.mjs";
import { constants as fsConstants } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readImageMetadata } from "./image-metadata.mjs";
import {
  normalizeThemeColor,
  normalizeThemeText,
} from "../assets/theme-package-validator.mjs";
import { decodeAndValidateSafeCss } from "../assets/safe-css-validator.mjs";
import {
  applyCompatOverridesToTemplate,
  compatProfileCachePath,
  COMPAT_PROFILE_PUBLIC_KEYS,
  COMPAT_PROFILE_URL,
  fetchCompatProfile,
} from "../assets/compat-profile-client.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const here = path.dirname(scriptPath);
const root = path.resolve(here, "..");
const SELECTOR_CONTRACT = JSON.parse(await fs.readFile(
  path.join(root, "assets", "selectors.json"), "utf8",
));
if (SELECTOR_CONTRACT.schema !== "codex-dream-skin-selectors/1" ||
  !Array.isArray(SELECTOR_CONTRACT.selectors)) {
  throw new Error("assets/selectors.json has an unsupported schema");
}
const SELECTOR_MAP = new Map();
for (const entry of SELECTOR_CONTRACT.selectors) {
  if (!entry?.key || !entry.selector || SELECTOR_MAP.has(entry.key)) {
    throw new Error(`assets/selectors.json has an invalid selector key: ${entry?.key || "<missing>"}`);
  }
  SELECTOR_MAP.set(entry.key, entry.selector);
}
const selectorFor = (key) => {
  const selector = SELECTOR_MAP.get(key);
  if (!selector) throw new Error(`Selector contract is missing ${key}`);
  return selector;
};
const selectorLiteral = (key) => JSON.stringify(selectorFor(key));
const stableTestidLiteral = (testid) => {
  if (!SELECTOR_CONTRACT.stableTestids?.includes(testid)) {
    throw new Error(`Selector contract is missing stable testid ${testid}`);
  }
  return JSON.stringify(`[data-testid="${testid}"]`);
};
const SKIN_VERSION = "1.13.0";
// .github/workflows/ci.yml's version-consistency check greps this file for a
// literal `const SKIN_VERSION = "...";` line, so the export stays a separate
// statement rather than an inline `export const`.
export { SKIN_VERSION };
// --- Remote compat profile (dreamskin-compat-profile/1) ----------------------
// Mirror of the macOS wiring: the signed profile fetch runs asynchronously and
// never blocks skinning; until it lands — and whenever it fails closed — the
// built-in contract from assets/selectors.json serves every session. A
// verified result only replaces selector strings of keys already present in
// SELECTOR_MAP (CDP probes stay in sync with the renderer contract) and is
// folded into the NEXT payload build; already-injected renderers are
// deliberately not retro-patched. The fetch starts from the main entry for
// payload-building modes only, so unit tests importing this module never touch
// the network and installer-facing --check-payload / --self-test runs stay
// deterministic and offline (run-tests.ps1 parses their combined output as
// JSON). DREAMSKIN_COMPAT_PROFILE=0 disables the fetch entirely.
const COMPAT_PROFILE_FETCH_MODES = new Set(["watch", "once", "verify"]);
let compatSelectorOverrides = null;
let compatProfileReady = Promise.resolve(false);
function startCompatProfileFetch() {
  if (process.env.DREAMSKIN_COMPAT_PROFILE === "0") return;
  compatProfileReady = fetchCompatProfile({
    url: COMPAT_PROFILE_URL,
    publicKeys: COMPAT_PROFILE_PUBLIC_KEYS,
    cachePath: compatProfileCachePath(),
    clientVersion: SKIN_VERSION,
    localContract: SELECTOR_MAP,
    onStatus: (reason) => console.error(`[dream-skin] compat profile not applied: ${reason}`),
  }).then((result) => {
    if (!result) return false;
    compatSelectorOverrides = result.overrides;
    for (const [key, selector] of Object.entries(result.overrides)) {
      SELECTOR_MAP.set(key, selector);
    }
    console.error(`[dream-skin] compat profile revision ${result.profile.revision} active ` +
      `(${Object.keys(result.overrides).length} selector overrides)`);
    return true;
  }).catch(() => false);
}
const MAX_ART_BYTES = 16 * 1024 * 1024;
const MAX_SAFE_CSS_BYTES = 256 * 1024;
const MAX_VIDEO_BYTES = 128 * 1024 * 1024;
const VIDEO_CHUNK_BYTES = 512 * 1024;
const STRONG_THEME_AUDIT_MS = 30000;
const MIN_RENDERER_VIEWPORT_WIDTH = 320;
const MIN_RENDERER_VIEWPORT_HEIGHT = 240;
const VISIBLE_WINDOW_STATES = new Set(["normal", "maximized", "fullscreen"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const BROWSER_ID_PATTERN = /^[A-Za-z0-9._-]{1,200}$/;
const WALLPAPER_ENGINE_CONTENT_SUFFIX = path.join("steamapps", "workshop", "content", "431960");
const OPERATION_UI_HOST_ID = "chatgpt-dream-skin-operation";
const OPERATION_UI_REGISTRY_KEY = "__CHATGPT_DREAM_SKIN_OPERATION_UI__";
const OPERATION_KINDS = new Set(["apply", "pause", "switch"]);
const OPERATION_UI_STATES = new Set(["success", "error", "cancelled"]);
// Remote desktop sessions composite through WARP (software D3D): a
// full-window video wallpaper there burns CPU in Chromium's "GPU" process
// and floods the remote stream. When the start script sets
// CODEX_DREAM_SKIN_POSTER=1 before spawning us, video themes degrade to a
// single captured poster frame in the renderer instead of continuous
// playback. Managed here as module state so tests can drive it directly.
let posterTransport = process.env.CODEX_DREAM_SKIN_POSTER === "1";
export function setPosterTransport(enabled) {
  posterTransport = enabled === true;
}
// Shared with macOS: in-renderer progress for pause/apply so both platforms feel the same.
const OPERATION_UI_CSS = `
  :host {
    all: initial;
    position: fixed;
    top: var(--dream-skin-operation-top, 0px);
    left: var(--dream-skin-operation-left, 0px);
    width: var(--dream-skin-operation-width, 100vw);
    height: var(--dream-skin-operation-height, 100vh);
    z-index: 2147483647;
    pointer-events: none;
    opacity: 0;
    display: grid;
    place-items: center;
    transition: opacity 180ms cubic-bezier(0.16, 1, 0.3, 1);
    font-family: "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
  }
  :host([data-visible="true"]) { opacity: 1; }
  .status {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    width: min(220px, calc(100% - 32px));
    min-height: 112px;
    padding: 18px 20px;
    border: 1px solid rgba(238, 239, 244, 0.16);
    border-radius: 8px;
    background: rgba(32, 33, 38, 0.94);
    color: #f3f3f6;
    box-shadow: 0 8px 24px rgba(12, 14, 19, 0.22);
    font-size: 13px;
    font-weight: 550;
    line-height: 1.35;
    text-align: center;
    transform: translateY(-4px) scale(0.98);
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  :host([data-visible="true"]) .status { transform: translateY(0) scale(1); }
  :host([data-tone="light"]) .status {
    border-color: #d9dbe3;
    background: rgba(248, 248, 251, 0.96);
    color: #25262c;
    box-shadow: 0 8px 24px rgba(31, 35, 48, 0.14);
  }
  .indicator {
    box-sizing: border-box;
    flex: 0 0 22px;
    width: 22px;
    height: 22px;
    color: #78a8f5;
  }
  :host([data-state="loading"]) .indicator {
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: dream-skin-operation-spin 720ms linear infinite;
  }
  :host([data-state="success"]) .indicator,
  :host([data-state="error"]) .indicator,
  :host([data-state="cancelled"]) .indicator {
    display: grid;
    place-items: center;
    border-radius: 50%;
    font-size: 16px;
    font-weight: 750;
  }
  :host([data-state="success"]) .indicator { color: #53b77b; }
  :host([data-state="success"]) .indicator::before { content: "✓"; }
  :host([data-state="error"]) .indicator { color: #e26d7e; }
  :host([data-state="error"]) .indicator::before { content: "!"; }
  :host([data-state="cancelled"]) .indicator { color: #a5a7b0; }
  :host([data-state="cancelled"]) .indicator::before { content: "×"; }
  .message { min-width: 0; overflow-wrap: anywhere; }
  @keyframes dream-skin-operation-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    :host, .status { transition: none; }
    :host([data-state="loading"]) .indicator {
      animation: none;
      border-top-color: currentColor;
      opacity: 0.65;
    }
  }
`;
let operationSequence = 0;

class CdpIdentityMismatchError extends Error {}

function parseArgs(argv) {
  const options = {
    port: 9335,
    mode: "watch",
    timeoutMs: 30000,
    screenshot: null,
    reload: false,
    browserId: null,
    softwareVideoDecode: false,
    suppressDecodeCompatibilityHint: false,
    themeDir: path.join(root, "assets"),
    pauseFile: null,
    operationKind: null,
    operationUiState: null,
    operationMessage: null,
    operationToken: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--once") options.mode = "once";
    else if (arg === "--watch") options.mode = "watch";
    else if (arg === "--verify") options.mode = "verify";
    else if (arg === "--remove") options.mode = "remove";
    else if (arg === "--begin-operation") options.mode = "begin-operation";
    else if (arg === "--finish-operation") options.mode = "finish-operation";
    else if (arg === "--timeout-ms") options.timeoutMs = Number(argv[++i]);
    else if (arg === "--browser-id") options.browserId = argv[++i];
    else if (arg === "--theme-dir") options.themeDir = path.resolve(argv[++i]);
    else if (arg === "--pause-file") options.pauseFile = path.resolve(argv[++i]);
    else if (arg === "--screenshot") options.screenshot = path.resolve(argv[++i]);
    else if (arg === "--operation-kind") options.operationKind = argv[++i];
    else if (arg === "--operation-ui-state") options.operationUiState = argv[++i];
    else if (arg === "--operation-message") options.operationMessage = argv[++i];
    else if (arg === "--operation-token") options.operationToken = argv[++i];
    else if (arg === "--reload") options.reload = true;
    else if (arg === "--software-video-decode") options.softwareVideoDecode = true;
    else if (arg === "--suppress-decode-compatibility-hint") options.suppressDecodeCompatibilityHint = true;
    else if (arg === "--self-test") options.mode = "self-test";
    else if (arg === "--check-payload") options.mode = "check-payload";
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 250 || options.timeoutMs > 120000) {
    throw new Error(`Invalid timeout: ${options.timeoutMs}`);
  }
  if (options.browserId !== null && !BROWSER_ID_PATTERN.test(options.browserId)) {
    throw new Error(`Invalid browser ID: ${options.browserId}`);
  }
  if (options.operationToken !== null && !/^\d{1,12}:\d{13}:\d{1,8}$/.test(options.operationToken)) {
    throw new Error("Invalid operation token");
  }
  if (options.mode === "begin-operation") {
    if (!OPERATION_KINDS.has(options.operationKind)) {
      throw new Error("Begin operation requires --operation-kind apply, pause, or switch");
    }
    if (!options.browserId) throw new Error("--browser-id is required in begin-operation mode");
  }
  if (options.mode === "finish-operation") {
    if (!OPERATION_UI_STATES.has(options.operationUiState)) {
      throw new Error("Finish operation requires --operation-ui-state success, error, or cancelled");
    }
    if (!options.operationToken) throw new Error("Finish operation requires --operation-token");
    if (typeof options.operationMessage !== "string" || options.operationMessage.length > 240
      || /[\r\n]/.test(options.operationMessage)) {
      throw new Error("Finish operation requires a single-line --operation-message up to 240 characters");
    }
    if (!options.browserId) throw new Error("--browser-id is required in finish-operation mode");
  }
  if (["watch", "once", "verify", "remove"].includes(options.mode) && !options.browserId) {
    throw new Error(`--browser-id is required in ${options.mode} mode`);
  }
  return options;
}

// Windows does not expose another process's real occlusion state through the
// renderer visibility API: Codex can stay "visible" while another borderless
// fullscreen game covers its monitor, and document.hidden does not reflect
// every minimized/covered state in time. A small persistent PowerShell probe
// owns the Win32 checks and prints one compact JSON snapshot per tick. The
// probe is embedded so the manager's extracted runtime does not need a new
// payload file (and no state file is written here).
const POWER_EVENT_NAME = "dream-skin-power";
const POWER_MONITOR_INTERVAL_MS = 1000;
const POWER_MONITOR_TRUE_SAMPLES = 2;
export const POWER_MONITOR_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$selfTest = $env:DREAMSKIN_POWER_SELFTEST -eq '1'
$source = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace DreamSkinPower {
using RECT = DreamSkinPower.Native.RECT;
public sealed class Snapshot {
  public int schemaVersion = 1;
  public bool covered;
  public bool minimized;
  public bool occluded;
  public bool foregroundFullscreen;
  public bool battery;
  public bool idle;
  public bool ambiguous;
  public string reason = "probe-error";
}
internal static class Native {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)]
  public struct WINDOWPLACEMENT {
    public int length; public int flags; public int showCmd;
    public POINT ptMinPosition; public POINT ptMaxPosition; public RECT rcNormalPosition;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct LASTINPUTINFO { public uint size; public uint tick; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
  [StructLayout(LayoutKind.Sequential)]
  public struct SYSTEM_POWER_STATUS {
    public byte ACLineStatus; public byte BatteryFlag; public byte BatteryLifePercent;
    public byte SystemStatusFlag; public int BatteryLifeTime; public int BatteryFullLifeTime;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO {
    public int cbSize; public RECT rcMonitor; public RECT rcWork; public int dwFlags;
  }
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr h, ref WINDOWPLACEMENT p);
  [DllImport("user32.dll")] public static extern bool GetLayeredWindowAttributes(IntPtr h, out uint k, out byte a, out uint f);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int p);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] public static extern int GetPackageFamilyName(IntPtr h, ref uint n, StringBuilder b);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern bool QueryFullProcessImageName(IntPtr h, int f, StringBuilder b, ref uint n);
  [DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS s);
  [DllImport("dwmapi.dll", EntryPoint="DwmGetWindowAttribute")] public static extern int DwmRect(IntPtr h, int a, out RECT r, int n);
  [DllImport("dwmapi.dll", EntryPoint="DwmGetWindowAttribute")] public static extern int DwmInt(IntPtr h, int a, out int v, int n);
}
public static class Probe {
  private const int GWL_EXSTYLE = -20;
  private const int WS_EX_TOOLWINDOW = 0x80;
  private const int WS_EX_TRANSPARENT = 0x20;
  private const int WS_EX_LAYERED = 0x80000;
  private const int LWA_COLORKEY = 1;
  private const int LWA_ALPHA = 2;
  private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
  private const int DWMWA_CLOAKED = 14;
  private const int GW_OWNER = 4;
  private const uint MONITOR_DEFAULTTONEAREST = 2;
  private struct WindowInfo { public IntPtr Handle; public int ProcessId; }

  private static bool IsCodexExecutable(string path) {
    if (String.IsNullOrEmpty(path)) return false;
    try {
      string full = System.IO.Path.GetFullPath(path);
      string app = System.IO.Path.GetDirectoryName(full) ?? "";
      string package = System.IO.Path.GetDirectoryName(app) ?? "";
      string root = System.IO.Path.GetDirectoryName(package) ?? "";
      string windowsApps = System.IO.Path.GetFullPath(System.IO.Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "WindowsApps"));
      string packageName = package == null ? "" : System.IO.Path.GetFileName(package);
      return String.Equals(System.IO.Path.GetFileName(full), "ChatGPT.exe", StringComparison.OrdinalIgnoreCase) &&
        String.Equals(System.IO.Path.GetFileName(app), "app", StringComparison.OrdinalIgnoreCase) &&
        String.Equals(root, windowsApps, StringComparison.OrdinalIgnoreCase) &&
        packageName.StartsWith("OpenAI.Codex_", StringComparison.OrdinalIgnoreCase) &&
        packageName.EndsWith("_2p2nqsd0c76g0", StringComparison.OrdinalIgnoreCase);
    } catch { return false; }
  }

  private static bool IsCodexProcess(int pid) {
    IntPtr h = Native.OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return false;
    try {
      StringBuilder family = new StringBuilder(128);
      uint length = (uint)family.Capacity;
      int result = Native.GetPackageFamilyName(h, ref length, family);
      if (result == 0) {
        return String.Equals(family.ToString(), "OpenAI.Codex_2p2nqsd0c76g0", StringComparison.OrdinalIgnoreCase);
      }
      if (result != 15700) return false;
      StringBuilder image = new StringBuilder(1024);
      length = (uint)image.Capacity;
      return Native.QueryFullProcessImageName(h, 0, image, ref length) && IsCodexExecutable(image.ToString());
    } finally { Native.CloseHandle(h); }
  }

  private static bool IsValid(RECT r) { return r.Right > r.Left && r.Bottom > r.Top; }
  private static long Area(RECT r) {
    return IsValid(r) ? ((long)r.Right - r.Left) * ((long)r.Bottom - r.Top) : 0L;
  }
  private static RECT R(int l, int t, int r, int b) {
    RECT value; value.Left = l; value.Top = t; value.Right = r; value.Bottom = b; return value;
  }
  private static RECT Clip(RECT r, RECT clip) {
    return R(Math.Max(r.Left, clip.Left), Math.Max(r.Top, clip.Top),
      Math.Min(r.Right, clip.Right), Math.Min(r.Bottom, clip.Bottom));
  }
  private static bool Covers(RECT outer, RECT inner) {
    return IsValid(outer) && IsValid(inner) && outer.Left <= inner.Left && outer.Top <= inner.Top &&
      outer.Right >= inner.Right && outer.Bottom >= inner.Bottom;
  }
  private static RECT VisualBounds(IntPtr h) {
    RECT r;
    if (Native.DwmRect(h, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) == 0 && IsValid(r)) return r;
    if (Native.GetWindowRect(h, out r) && IsValid(r)) return r;
    return R(0, 0, 0, 0);
  }
  private static bool IsCloaked(IntPtr h) {
    int value;
    return Native.DwmInt(h, DWMWA_CLOAKED, out value, sizeof(int)) == 0 && value != 0;
  }
  private static bool IsExcludedShell(IntPtr h) {
    StringBuilder name = new StringBuilder(64);
    int n = Native.GetClassName(h, name, name.Capacity);
    if (n <= 0) return false;
    string cls = name.ToString();
    return cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd";
  }
  private static bool IsMainCandidate(IntPtr h, out RECT bounds) {
    bounds = R(0, 0, 0, 0);
    if (Native.GetWindow(h, GW_OWNER) != IntPtr.Zero) return false;
    if ((Native.GetWindowLong(h, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) != 0) return false;
    if (!Native.IsWindowVisible(h) && !Native.IsIconic(h)) return false;
    Native.WINDOWPLACEMENT placement = new Native.WINDOWPLACEMENT();
    placement.length = Marshal.SizeOf(typeof(Native.WINDOWPLACEMENT));
    if (!Native.GetWindowPlacement(h, ref placement)) return false;
    bounds = placement.rcNormalPosition;
    return ((long)bounds.Right - bounds.Left) >= 320 && ((long)bounds.Bottom - bounds.Top) >= 240;
  }
  private static bool IsOpaqueAbove(IntPtr h) {
    if (!Native.IsWindowVisible(h) || Native.IsIconic(h) || IsCloaked(h) || IsExcludedShell(h)) return false;
    int ex = Native.GetWindowLong(h, GWL_EXSTYLE);
    if ((ex & WS_EX_TRANSPARENT) != 0) return false;
    if ((ex & WS_EX_LAYERED) != 0) {
      uint key; uint flags; byte alpha;
      if (!Native.GetLayeredWindowAttributes(h, out key, out alpha, out flags)) return false;
      if ((flags & LWA_COLORKEY) != 0) return false;
      if ((flags & LWA_ALPHA) != 0 && alpha < 250) return false;
    }
    return IsValid(VisualBounds(h));
  }
  private static RECT MonitorBounds(IntPtr h) {
    IntPtr monitor = Native.MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
    if (monitor == IntPtr.Zero) return R(0, 0, 0, 0);
    Native.MONITORINFO info = new Native.MONITORINFO();
    info.cbSize = Marshal.SizeOf(typeof(Native.MONITORINFO));
    return Native.GetMonitorInfo(monitor, ref info) ? info.rcMonitor : R(0, 0, 0, 0);
  }
  private static bool FullyCovered(RECT target, List<RECT> rects) {
    long total = Area(target);
    if (total <= 0 || rects.Count == 0) return false;
    List<int> xs = new List<int>(); xs.Add(target.Left); xs.Add(target.Right);
    for (int i = 0; i < rects.Count; i++) {
      RECT c = Clip(rects[i], target);
      if (IsValid(c)) { xs.Add(c.Left); xs.Add(c.Right); }
    }
    xs.Sort();
    List<int> edges = new List<int>();
    for (int i = 0; i < xs.Count; i++) if (edges.Count == 0 || edges[edges.Count - 1] != xs[i]) edges.Add(xs[i]);
    long covered = 0;
    for (int i = 0; i + 1 < edges.Count; i++) {
      int x1 = edges[i]; int x2 = edges[i + 1];
      List<int[]> ranges = new List<int[]>();
      for (int j = 0; j < rects.Count; j++) {
        RECT c = Clip(rects[j], target);
        if (IsValid(c) && c.Left <= x1 && c.Right >= x2) { int[] pair = new int[2]; pair[0] = c.Top; pair[1] = c.Bottom; ranges.Add(pair); }
      }
      if (ranges.Count == 0) continue;
      ranges.Sort(delegate(int[] a, int[] b) { return a[0].CompareTo(b[0]); });
      long y = 0; int top = ranges[0][0]; int bottom = ranges[0][1];
      for (int k = 1; k < ranges.Count; k++) {
        if (ranges[k][0] <= bottom) { if (ranges[k][1] > bottom) bottom = ranges[k][1]; }
        else { y += (long)(bottom - top); top = ranges[k][0]; bottom = ranges[k][1]; }
      }
      y += (long)(bottom - top);
      long height = (long)target.Bottom - target.Top;
      if (y > height) y = height;
      covered += ((long)x2 - x1) * y;
    }
    return covered >= total;
  }
  private static bool BatteryFromStatus(byte ac, byte flag) {
    if (ac != 0 || flag == 255 || (flag & 128) != 0 || (flag & 8) != 0) return false;
    return true;
  }
  private static bool ReadBattery() {
    Native.SYSTEM_POWER_STATUS status;
    return Native.GetSystemPowerStatus(out status) && BatteryFromStatus(status.ACLineStatus, status.BatteryFlag);
  }

  public static Snapshot Sample() {
    Snapshot s = new Snapshot();
    s.battery = ReadBattery();
    Native.LASTINPUTINFO input = new Native.LASTINPUTINFO();
    input.size = (uint)Marshal.SizeOf(typeof(Native.LASTINPUTINFO));
    s.idle = Native.GetLastInputInfo(ref input) && unchecked((uint)Environment.TickCount - input.tick) >= 120000;
    List<WindowInfo> windows = new List<WindowInfo>();
    Native.EnumProc callback = delegate(IntPtr h, IntPtr l) {
      uint pid; Native.GetWindowThreadProcessId(h, out pid);
      WindowInfo info; info.Handle = h; info.ProcessId = (int)pid;
      windows.Add(info); return true;
    };
    Native.EnumWindows(callback, IntPtr.Zero);
    GC.KeepAlive(callback);
    IntPtr target = IntPtr.Zero; int targetIndex = -1; long bestArea = -1; int candidates = 0;
    Dictionary<int, bool> identity = new Dictionary<int, bool>();
    for (int i = 0; i < windows.Count; i++) {
      RECT candidateBounds;
      if (!IsMainCandidate(windows[i].Handle, out candidateBounds)) continue;
      bool isCodex;
      if (!identity.TryGetValue(windows[i].ProcessId, out isCodex)) {
        isCodex = IsCodexProcess(windows[i].ProcessId);
        identity[windows[i].ProcessId] = isCodex;
      }
      if (!isCodex) continue;
      candidates++;
      long area = Area(candidateBounds);
      if (area > bestArea) { bestArea = area; target = windows[i].Handle; targetIndex = i; }
    }
    if (target == IntPtr.Zero) { s.reason = "no-target"; return s; }
    if (candidates > 1) { s.ambiguous = true; s.reason = "ambiguous-target"; return s; }
    if (Native.IsIconic(target)) { s.minimized = true; s.covered = true; s.reason = "minimized"; return s; }
    if (!Native.IsWindowVisible(target) || IsCloaked(target)) { s.covered = true; s.reason = "hidden"; return s; }
    RECT targetRect = VisualBounds(target);
    if (!IsValid(targetRect)) { s.reason = "invalid-target-bounds"; return s; }
    List<RECT> above = new List<RECT>();
    for (int i = 0; i < targetIndex; i++) {
      if (windows[i].Handle == target || !IsOpaqueAbove(windows[i].Handle)) continue;
      RECT r = VisualBounds(windows[i].Handle);
      if (IsValid(r)) above.Add(r);
    }
    IntPtr foreground = Native.GetForegroundWindow();
    if (foreground != IntPtr.Zero && foreground != target && IsOpaqueAbove(foreground)) {
      RECT fg = VisualBounds(foreground);
      RECT monitor = MonitorBounds(target);
      bool targetOnMonitor = IsValid(monitor) && Covers(monitor, targetRect);
      bool fgCoversMonitor = IsValid(monitor) && fg.Left <= monitor.Left + 2 && fg.Top <= monitor.Top + 2 &&
        fg.Right >= monitor.Right - 2 && fg.Bottom >= monitor.Bottom - 2;
      s.foregroundFullscreen = Covers(fg, targetRect) && targetOnMonitor && fgCoversMonitor;
    }
    s.occluded = FullyCovered(targetRect, above);
    if (s.occluded) { s.covered = true; s.reason = s.foregroundFullscreen ? "foreground-fullscreen" : "occluded"; }
    else { s.reason = "visible"; }
    return s;
  }

  public static bool SelfTest() {
    RECT target = R(0, 0, 100, 100);
    List<RECT> one = new List<RECT>(); one.Add(R(-10, -10, 110, 110));
    if (!FullyCovered(target, one)) return false;
    List<RECT> partial = new List<RECT>(); partial.Add(R(0, 0, 99, 100));
    if (FullyCovered(target, partial)) return false;
    List<RECT> split = new List<RECT>(); split.Add(R(0, 0, 50, 100)); split.Add(R(50, 0, 100, 100));
    if (!FullyCovered(target, split)) return false;
    List<RECT> rows = new List<RECT>();
    rows.Add(R(0, 0, 100, 40)); rows.Add(R(0, 40, 100, 60)); rows.Add(R(0, 60, 100, 100));
    if (!FullyCovered(target, rows)) return false;
    if (BatteryFromStatus(1, 2) || BatteryFromStatus(0, 128) || BatteryFromStatus(0, 255) ||
        BatteryFromStatus(0, 10) || !BatteryFromStatus(0, 2)) return false;
    string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
    if (!IsCodexExecutable(System.IO.Path.Combine(programFiles, "WindowsApps",
        "OpenAI.Codex_1.0.0.0_x64__2p2nqsd0c76g0", "app", "ChatGPT.exe"))) return false;
    if (IsCodexExecutable(System.IO.Path.Combine(System.IO.Path.GetTempPath(),"ChatGPT.exe"))) return false;
    return true;
  }
}
}
'@
Add-Type -TypeDefinition $source -Language CSharp
if ($selfTest) {
  if (-not [DreamSkinPower.Probe]::SelfTest()) { throw 'Power monitor self-test failed.' }
  [Console]::Out.WriteLine('{"pass":true}')
  exit 0
}
$intervalMs = __INTERVAL_MS__
while ($true) {
  $snapshot = $null
  try { $snapshot = [DreamSkinPower.Probe]::Sample() } catch {
    $snapshot = New-Object DreamSkinPower.Snapshot
    $snapshot.reason = 'probe-error'
  }
  try { $line = $snapshot | ConvertTo-Json -Compress } catch {
    $line = '{"schemaVersion":1,"covered":false,"battery":false,"reason":"probe-error"}'
  }
  [Console]::Out.WriteLine($line)
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds $intervalMs
}`;

export function normalizePowerState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { covered: false, battery: false };
  }
  return {
    covered: value.covered === true && value.ambiguous !== true,
    battery: value.battery === true,
  };
}

export function parsePowerMonitorLine(line) {
  if (typeof line !== "string") return null;
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      parsed.schemaVersion !== 1 ||
      typeof parsed.covered !== "boolean" || typeof parsed.battery !== "boolean") return null;
  return {
    ...normalizePowerState(parsed),
    ...(parsed.idle === true ? {idle:true} : {}),
    minimized: parsed.minimized === true,
    occluded: parsed.occluded === true,
    foregroundFullscreen: parsed.foregroundFullscreen === true,
    ambiguous: parsed.ambiguous === true,
    reason: typeof parsed.reason === "string" && /^[a-z-]{1,40}$/.test(parsed.reason)
      ? parsed.reason : "unknown",
  };
}

// A transient window switch can briefly expose an occlusion/fullscreen sample.
// Require consecutive strong "covered" samples before pausing playback, but
// resume immediately so a restored app never gets stuck in a paused state.
export function createPowerStateFilter({ trueSamples = POWER_MONITOR_TRUE_SAMPLES } = {}) {
  const required = Math.max(1, Math.min(10, Number.isInteger(trueSamples) ? trueSamples : POWER_MONITOR_TRUE_SAMPLES));
  let covered = false;
  let coveredStreak = 0;
  let battery = false;
  return (sample) => {
    const normalized = normalizePowerState(sample);
    battery = normalized.battery;
    if (normalized.covered) {
      coveredStreak = Math.min(required, coveredStreak + 1);
      if (coveredStreak >= required) covered = true;
    } else {
      coveredStreak = 0;
      covered = false;
    }
    return { covered, battery };
  };
}

export function resolvePowerPolicy(env = process.env) {
  return {
    pauseWhenCovered: env.CODEX_DREAM_SKIN_POWER_PAUSE !== "0",
    // Battery saver changes visible motion/frame cadence, so it stays opt-in.
    saveOnBattery: env.CODEX_DREAM_SKIN_BATTERY_SAVER === "1",
  };
}

export function resolvePowerEventDetail(sample, policy = {}) {
  const normalized = normalizePowerState(sample);
  const pauseWhenCovered = policy.pauseWhenCovered !== false;
  const saveOnBattery = policy.saveOnBattery === true;
  return {
    covered: pauseWhenCovered && normalized.covered,
    battery: saveOnBattery && normalized.battery,
  };
}

export function powerEventExpression(detail) {
  const resolved = normalizePowerState(detail);
  return `window.dispatchEvent(new CustomEvent(${JSON.stringify(POWER_EVENT_NAME)}, ` +
    `{ detail: { covered: ${resolved.covered}, battery: ${resolved.battery} } }))`;
}

export async function notifyPowerSessions(sessions, detail, onError = null) {
  const expression = powerEventExpression(detail);
  const candidates = sessions instanceof Map ? [...sessions.values()] : [...sessions];
  const results = await Promise.allSettled(candidates.map((session) => session.evaluate(expression)));
  const rejected = results.find((result) => result.status === "rejected");
  if (rejected && typeof onError === "function") onError(rejected.reason);
  return rejected ? results.length - 1 : results.length;
}

function windowsPowerShellPath(env = process.env) {
  const systemRoot = env.SystemRoot || env.windir || "C:\\Windows";
  return path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function encodedPowerShellCommand(script) {
  return Buffer.from(script, "utf16le").toString("base64");
}

export function powerMonitorArguments(intervalMs) {
  const script = POWER_MONITOR_SCRIPT.replace("__INTERVAL_MS__", String(intervalMs));
  // Windows limits a process command line to 32767 characters. Keep the
  // immutable probe source gzip+base64 packed and decode it inside the host;
  // the tiny bootstrap stays far below that ceiling on every Node/PowerShell
  // invocation path.
  const compressed = gzipSync(Buffer.from(script, "utf8")).toString("base64");
  const bootstrap = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.IO.Compression",
    `$z=[Convert]::FromBase64String('${compressed}')`,
    "$m=New-Object IO.MemoryStream(,$z)",
    "$g=New-Object IO.Compression.GZipStream($m,[IO.Compression.CompressionMode]::Decompress)",
    "$r=New-Object IO.StreamReader($g,[Text.Encoding]::UTF8)",
    "& ([ScriptBlock]::Create($r.ReadToEnd()))",
  ].join(";");
  return [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden",
    "-EncodedCommand", encodedPowerShellCommand(bootstrap),
  ];
}

export function createPowerMonitor({
  platform = process.platform,
  env = process.env,
  spawnImpl = spawn,
  logger = console,
  intervalMs = POWER_MONITOR_INTERVAL_MS,
  trueSamples = POWER_MONITOR_TRUE_SAMPLES,
  restartDelayMs = 5000,
  maxRestartDelayMs = 30000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  onState = null,
} = {}) {
  const listeners = new Set();
  if (typeof onState === "function") listeners.add(onState);
  const disabled = platform !== "win32" || env.CODEX_DREAM_SKIN_POWER_MONITOR === "0";
  let started = false;
  let child = null;
  let generation = 0;
  let restartTimer = null;
  let currentRestartDelay = Math.max(100, Number(restartDelayMs) || 5000);
  let state = { covered: false, battery: false };
  let lastLogAt = 0;
  let filter = createPowerStateFilter({ trueSamples });

  const notify = (next, meta) => {
    state = { ...next };
    for (const listener of listeners) {
      try { listener(state, meta); } catch {}
    }
  };
  const logFailure = (message) => {
    const now = Date.now();
    if (now - lastLogAt < 30000) return;
    lastLogAt = now;
    try { logger?.error?.(message); } catch {}
  };
  const emitSafeResume = (reason) => {
    filter = createPowerStateFilter({ trueSamples });
    if (state.covered || state.battery) notify({ covered: false, battery: false }, { raw: null, changed: true, safeFallback: true, reason });
  };
  const scheduleRestart = () => {
    if (!started || restartTimer) return;
    const delay = currentRestartDelay;
    currentRestartDelay = Math.min(Math.max(100, Number(maxRestartDelayMs) || 30000), currentRestartDelay * 2);
    restartTimer = setTimeoutImpl(() => {
      restartTimer = null;
      if (started) spawnProbe();
    }, delay);
  };

  function spawnProbe() {
    if (!started || child) return;
    const token = ++generation;
    let handle;
    try {
      handle = spawnImpl(windowsPowerShellPath(env), powerMonitorArguments(intervalMs), {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      logFailure("[dream-skin] power monitor unavailable; keeping visuals active");
      scheduleRestart();
      return;
    }
    child = handle;
    let text = "";
    let stderrSeen = false;
    let handled = false;
    const finish = (reason) => {
      if (handled || token !== generation) return;
      handled = true;
      if (child === handle) child = null;
      emitSafeResume(reason);
      if (started) {
        logFailure("[dream-skin] power monitor unavailable; keeping visuals active");
        scheduleRestart();
      }
    };
    handle.stdout?.setEncoding?.("utf8");
    handle.stderr?.setEncoding?.("utf8");
    handle.stdout?.on?.("data", (chunk) => {
      if (token !== generation) return;
      text += String(chunk);
      if (text.length > 8192) text = text.slice(-4096);
      let newline;
      while ((newline = text.indexOf("\n")) >= 0) {
        const line = text.slice(0, newline);
        text = text.slice(newline + 1);
        const parsed = parsePowerMonitorLine(line);
        if (!parsed) continue;
        currentRestartDelay = Math.max(100, Number(restartDelayMs) || 5000);
        const next = filter(parsed);
        const changed = next.covered !== state.covered || next.battery !== state.battery;
        notify(next, { raw: parsed, changed, safeFallback: false, reason: parsed.reason });
      }
    });
    handle.stderr?.on?.("data", (chunk) => {
      if (String(chunk).trim()) stderrSeen = true;
    });
    handle.once?.("error", () => finish("spawn-error"));
    handle.once?.("exit", () => finish(stderrSeen ? "probe-stderr" : "probe-exit"));
  }

  return {
    get disabled() { return disabled; },
    get state() { return { ...state }; },
    onState(listener) {
      if (typeof listener !== "function") return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      if (started || disabled) return false;
      started = true;
      currentRestartDelay = Math.max(100, Number(restartDelayMs) || 5000);
      spawnProbe();
      return true;
    },
    stop() {
      if (!started && !child) return;
      started = false;
      generation += 1;
      if (restartTimer) clearTimeoutImpl(restartTimer);
      restartTimer = null;
      const running = child;
      child = null;
      if (running) {
        try { running.kill?.(); } catch {}
      }
    },
  };
}

export async function runPowerMonitorSelfTest({
  platform = process.platform,
  env = process.env,
  spawnImpl = spawn,
  timeoutMs = 15000,
} = {}) {
  if (platform !== "win32") return { pass: true, skipped: "non-windows" };
  return new Promise((resolve) => {
    let handle;
    try {
      handle = spawnImpl(windowsPowerShellPath(env), powerMonitorArguments(POWER_MONITOR_INTERVAL_MS), {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...env, DREAMSKIN_POWER_SELFTEST: "1" },
      });
    } catch {
      resolve({ pass: false, error: "spawn-failed" });
      return;
    }
    let text = "";
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { handle.kill?.(); } catch {}
      finish({ pass: false, error: "timeout" });
    }, timeoutMs);
    handle.stdout?.setEncoding?.("utf8");
    handle.stdout?.on?.("data", (chunk) => { text += String(chunk); if (text.length > 4096) text = text.slice(-2048); });
    handle.once?.("error", () => finish({ pass: false, error: "spawn-error" }));
    handle.once?.("exit", () => {
      const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      for (const line of lines) {
        try {
          if (JSON.parse(line)?.pass === true) {
            finish({ pass: true });
            return;
          }
        } catch {}
      }
      finish({ pass: false, error: "invalid-self-test-output" });
    });
  });
}

function validatedDebuggerUrl(target, port) {
  const url = new URL(target.webSocketDebuggerUrl);
  const pathIsValid = /^\/devtools\/(?:page|browser)\/[A-Za-z0-9._-]{1,200}$/.test(url.pathname);
  if (url.protocol !== "ws:" || !LOOPBACK_HOSTS.has(url.hostname) || Number(url.port) !== port ||
      url.username || url.password || url.search || url.hash || !pathIsValid) {
    throw new Error("Rejected a CDP WebSocket URL outside the allowed loopback endpoint shape");
  }
  return url.href;
}

function parseCdpMessage(data) {
  try {
    const message = JSON.parse(String(data));
    return message && typeof message === "object" ? message : null;
  } catch {
    return null;
  }
}

function checkedRendererResult(result) {
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
    throw new Error(`Renderer evaluation failed: ${detail}`);
  }
  return result.result;
}

function browserIdFromVersion(version, port) {
  const url = validatedDebuggerUrl(version, port);
  const parsed = new URL(url);
  const match = parsed.pathname.match(/^\/devtools\/browser\/([A-Za-z0-9._-]{1,200})$/);
  if (!match || parsed.search || parsed.hash || !BROWSER_ID_PATTERN.test(match[1])) {
    throw new Error("Rejected an invalid CDP browser identity URL");
  }
  return match[1];
}

function isValidCdpPageTarget(item, port) {
  if (item?.type !== "page" || !item.url?.startsWith("app://") || typeof item.id !== "string" ||
      !BROWSER_ID_PATTERN.test(item.id) || !item.webSocketDebuggerUrl) return false;
  try {
    const debuggerUrl = new URL(validatedDebuggerUrl(item, port));
    return debuggerUrl.pathname === `/devtools/page/${item.id}`;
  } catch {
    return false;
  }
}

class CdpSession {
  constructor(target, port) {
    this.target = target;
    this.ws = new WebSocket(validatedDebuggerUrl(target, port));
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }

  async open() {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        try { this.ws.close(); } catch {}
        reject(new Error("CDP WebSocket open timed out"));
      }, 5000);
      this.ws.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("CDP WebSocket open failed")); }, { once: true });
    });
    this.ws.addEventListener("message", (event) => this.onMessage(event));
    this.ws.addEventListener("error", () => this.close());
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const waiter of this.pending.values()) {
        clearTimeout(waiter.timeout);
        waiter.reject(new Error("CDP socket closed"));
      }
      this.pending.clear();
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  onMessage(event) {
    const message = parseCdpMessage(event.data);
    if (!message) {
      this.close();
      return;
    }
    if (message.id) {
      const waiter = this.pending.get(message.id);
      if (!waiter) {
        // Timed-out Runtime calls can resolve later with a retained object.
        const orphan = message.result?.result?.objectId;
        if (typeof orphan === "string" && orphan) releaseRuntimeObject(this, orphan);
        return;
      }
      clearTimeout(waiter.timeout);
      this.pending.delete(message.id);
      if (message.error) {
        // Keep the numeric CDP code on the rejection: classifyNativeWindowError
        // reads it directly instead of re-parsing the human-readable message,
        // which Codex builds are free to reword at any time.
        const error = new Error(`${message.error.message} (${message.error.code})`);
        error.cdpCode = message.error.code;
        waiter.reject(error);
      } else waiter.resolve(message.result);
      return;
    }
    for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {});
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }

  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error("CDP session is closed"));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, 10000);
      this.pending.set(id, { resolve, reject, timeout });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    });
    return checkedRendererResult(result)?.value;
  }

  close() {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timeout);
      waiter.reject(new Error("CDP session closed"));
    }
    this.pending.clear();
    if (!this.closed) {
      try { this.ws.close(); } catch {}
    }
    this.closed = true;
  }
}

class BrowserIdentityAnchor {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.closed = false;
    this.ws.addEventListener("close", () => { this.closed = true; });
    this.ws.addEventListener("error", () => {
      this.closed = true;
      try { this.ws.close(); } catch {}
    });
  }

  async open() {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.close();
        reject(new Error("CDP browser identity WebSocket open timed out"));
      }, 5000);
      this.ws.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener("error", () => {
        clearTimeout(timeout);
        reject(new Error("CDP browser identity WebSocket open failed"));
      }, { once: true });
      this.ws.addEventListener("close", () => {
        clearTimeout(timeout);
        reject(new Error("CDP browser identity WebSocket closed during startup"));
      }, { once: true });
    });
    if (this.closed) throw new Error("CDP browser identity WebSocket is already closed");
    return this;
  }

  close() {
    if (!this.closed) {
      try { this.ws.close(); } catch {}
    }
    this.closed = true;
  }
}

async function fetchCdpJson(port, resource) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`http://127.0.0.1:${port}${resource}`, {
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function listAppTargets(port, expectedBrowserId = null) {
  const targets = await fetchCdpJson(port, "/json/list");
  if (!Array.isArray(targets)) throw new Error("CDP target list is not an array");
  if (expectedBrowserId) {
    const version = await fetchCdpJson(port, "/json/version");
    const actualBrowserId = browserIdFromVersion(version, port);
    if (actualBrowserId !== expectedBrowserId) {
      throw new CdpIdentityMismatchError(
        `CDP browser identity changed from ${expectedBrowserId} to ${actualBrowserId}`,
      );
    }
  }
  return targets.filter((item) => isValidCdpPageTarget(item, port));
}

async function connectBrowserIdentityAnchor(port, expectedBrowserId) {
  const version = await fetchCdpJson(port, "/json/version");
  const actualBrowserId = browserIdFromVersion(version, port);
  if (actualBrowserId !== expectedBrowserId) {
    throw new CdpIdentityMismatchError(
      `CDP browser identity changed from ${expectedBrowserId} to ${actualBrowserId}`,
    );
  }
  return new BrowserIdentityAnchor(validatedDebuggerUrl(version, port)).open();
}

const THEME_CHOICES = {
  // "none" keeps the PowerShell side entirely away from Codex config.toml:
  // no appearanceTheme pin, no managed light-code/chrome keys, no transaction.
  // It renders like "auto" (the shell follows Codex/OS natively).
  appearance: new Set(["auto", "light", "dark", "none"]),
  ui: new Set(["wallpaper-only", "full"]),
  safeArea: new Set(["auto", "left", "right", "center", "none"]),
  taskMode: new Set(["auto", "ambient", "banner", "full", "off"]),
};

function normalizedUnit(value, name) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1) {
    throw new Error(`${name} must be null or a number between 0 and 1`);
  }
  return number;
}

function normalizedChoice(value, name, choices, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  if (!choices.has(value)) throw new Error(`${name} has an unsupported value: ${value}`);
  return value;
}

function normalizedText(value, name, fallback, maxLength = 120) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f]/.test(value)) {
    throw new Error(`${name} must be a short single-line string`);
  }
  return value;
}

function normalizedLoopbackStreamUrl(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = normalizedText(value, "media.streamUrl", null, 400);
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error("media.streamUrl must be an absolute URL");
  }
  const safePath = /^\/[A-Za-z0-9_-]{16,128}\/stream\.mp4$/.test(parsed.pathname);
  if (parsed.protocol !== "http:" || !LOOPBACK_HOSTS.has(parsed.hostname) || !parsed.port ||
      parsed.username || parsed.password || parsed.search || parsed.hash || !safePath) {
    throw new Error("media.streamUrl must be a tokenized loopback HTTP MP4 endpoint");
  }
  return parsed.href;
}

function isPathInside(rootPath, candidatePath) {
  const relative = path.relative(rootPath, candidatePath);
  return Boolean(relative) && !relative.startsWith(`..${path.sep}`) && relative !== ".." &&
    !path.isAbsolute(relative);
}

function normalizeRelativeMediaPath(value, name) {
  const relativePath = normalizedText(value, name, null, 240);
  if (!relativePath || path.isAbsolute(relativePath)) {
    throw new Error(`${name} must be a relative path`);
  }
  const normalized = path.normalize(relativePath);
  if (!isPathInside(".", normalized)) {
    throw new Error(`${name} must remain inside the Wallpaper Engine item directory`);
  }
  return normalized;
}

function normalizeWallpaperEngineReference(rawMedia) {
  if (rawMedia.source === null || rawMedia.source === undefined || rawMedia.source === "") {
    return null;
  }
  if (rawMedia.source !== "wallpaper-engine-local") {
    throw new Error("media.source has an unsupported value");
  }
  const workshopId = normalizedText(rawMedia.workshopId, "media.workshopId", null, 20);
  if (!workshopId || !/^\d{1,20}$/.test(workshopId)) {
    throw new Error("media.workshopId must be a numeric Workshop item ID");
  }
  const workshopRoot = normalizedText(rawMedia.workshopRoot, "media.workshopRoot", null, 1024);
  if (!workshopRoot || !path.isAbsolute(workshopRoot)) {
    throw new Error("media.workshopRoot must be an absolute Steam Workshop content path");
  }
  const normalizedRoot = path.normalize(workshopRoot).replace(/[\\/]+$/, "");
  if (!normalizedRoot.toLowerCase().endsWith(WALLPAPER_ENGINE_CONTENT_SUFFIX.toLowerCase())) {
    throw new Error("media.workshopRoot is not the Wallpaper Engine Workshop content directory");
  }
  return {
    workshopId,
    workshopRoot: normalizedRoot,
    relativePath: normalizeRelativeMediaPath(rawMedia.relativePath, "media.relativePath"),
  };
}

async function resolveWallpaperEngineMedia(reference) {
  const realWorkshopRoot = await fs.realpath(reference.workshopRoot);
  const workshopDirectory = path.resolve(reference.workshopRoot, reference.workshopId);
  if (!isPathInside(reference.workshopRoot, workshopDirectory)) {
    throw new Error("Wallpaper Engine Workshop item directory escaped its content root");
  }
  const realWorkshopDirectory = await fs.realpath(workshopDirectory);
  if (!isPathInside(realWorkshopRoot, realWorkshopDirectory)) {
    throw new Error("Wallpaper Engine Workshop item directory escaped through a link or junction");
  }
  const mediaPath = path.resolve(workshopDirectory, reference.relativePath);
  if (!isPathInside(workshopDirectory, mediaPath)) {
    throw new Error("Wallpaper Engine media escaped its item directory");
  }
  const realMediaPath = await fs.realpath(mediaPath);
  if (!isPathInside(realWorkshopDirectory, realMediaPath)) {
    throw new Error("Wallpaper Engine media escaped through a link or junction");
  }
  return realMediaPath;
}

async function resolvePerformanceProxy(rawMedia, themeDir) {
  if (rawMedia.proxy === null || rawMedia.proxy === undefined || rawMedia.proxy === "") return null;
  const relativePath = normalizeRelativeMediaPath(rawMedia.proxy, "media.proxy");
  const parts = relativePath.split(/[\\/]+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "media-cache") {
    throw new Error("media.proxy must be a file directly inside media-cache");
  }
  const directoryName = path.basename(themeDir).toLowerCase();
  const parent = path.dirname(themeDir);
  const stateRoot = directoryName === "active-theme" ? parent
    : path.basename(parent).toLowerCase() === "themes" ? path.dirname(parent)
    : null;
  if (!stateRoot) throw new Error("media.proxy requires a managed theme directory");
  const cacheRoot = path.resolve(stateRoot, "media-cache");
  const proxyPath = path.resolve(stateRoot, relativePath);
  if (!isPathInside(cacheRoot, proxyPath)) {
    throw new Error("media.proxy escaped media-cache");
  }
  const [realCacheRoot, realProxyPath] = await Promise.all([
    fs.realpath(cacheRoot),
    fs.realpath(proxyPath),
  ]);
  if (realCacheRoot !== cacheRoot || realProxyPath !== proxyPath ||
      !isPathInside(realCacheRoot, realProxyPath)) {
    throw new Error("media.proxy escaped media-cache through a link or junction");
  }
  if (!new Set([".mp4", ".webm"]).has(path.extname(realProxyPath).toLowerCase())) {
    throw new Error("media.proxy must be an MP4 or WebM video");
  }
  return realProxyPath;
}

function videoFileKey(stat) {
  return JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]);
}

function videoFileIdentity(stat) {
  return createHash("sha256").update(videoFileKey(stat)).digest("hex");
}

async function readVideoSignature(videoPath, extension) {
  const handle = await fs.open(videoPath, "r");
  try {
    const buffer = Buffer.alloc(64);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const header = buffer.subarray(0, bytesRead);
    if (extension === ".mp4" && header.length >= 12 && header.toString("ascii", 4, 8) === "ftyp") {
      return "video/mp4";
    }
    if (extension === ".webm" && header.length >= 4 &&
        header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) {
      return "video/webm";
    }
  throw new Error(`Video container signature does not match ${extension}`);
  } finally {
    await handle.close();
  }
}

function sameFileStat(left, right) {
  return left.isFile() && right.isFile()
    && left.dev === right.dev
    && left.ino === right.ino
    && left.size === right.size
    && left.mtimeMs === right.mtimeMs
    && left.ctimeMs === right.ctimeMs
    && left.mtimeNs === right.mtimeNs
    && left.ctimeNs === right.ctimeNs;
}

function isContainedRelativePath(relativePath) {
  return relativePath !== ""
    && !path.isAbsolute(relativePath)
    && relativePath !== ".."
    && !relativePath.startsWith(`..${path.sep}`);
}

async function loadSafeCss(themeRoot) {
  const cssPath = path.join(themeRoot, "theme.css");
  let handle;
  try {
    handle = await fs.open(cssPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code === "ELOOP") throw new Error("Theme Safe CSS must not be a symbolic link");
    throw error;
  }
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size < 1 || before.size > MAX_SAFE_CSS_BYTES) {
      throw new Error(`Theme Safe CSS must be a non-empty file no larger than ${MAX_SAFE_CSS_BYTES} bytes`);
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!sameFileStat(before, after) || bytes.length !== after.size) {
      throw new Error("Theme Safe CSS changed while being loaded");
    }
    const { source, runtimeSource, validation } = decodeAndValidateSafeCss(bytes);
    return { path: cssPath, runtimeSource, source, stat: after, validation };
  } finally {
    await handle.close();
  }
}

// Optional dark companion, local to the active image's content hash.
// The theme manifest cannot specify a path or enable external file reads.
export async function darkCompanion(root, identity) {
  if (!/^[a-f0-9]{64}$/.test(identity)) return null;
  const dir = path.join(root,"appearance-pairs");
  const file = path.join(dir,identity + ".png");
  try {
    if (!(await fs.lstat(root)).isDirectory() || !(await fs.lstat(dir)).isDirectory()) return null;
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > MAX_ART_BYTES) return null;
    const handle = await fs.open(file,fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
    try {
      const current = await handle.stat();
      if (current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size) return null;
      const bytes = Buffer.alloc(stat.size);
      const {bytesRead} = await handle.read(bytes,0,bytes.length,0);
      if (bytesRead !== stat.size || !readImageMetadata(bytes, ".png")) return null;
      return "data:image/png;base64," + bytes.toString("base64");
    } finally { await handle.close(); }
  } catch { return null; }
}


// Keep just the last active movie. Recheck identity on the open handle and
// the path so a replacement during a read cannot populate the new file's key.
let lastBatterySource;
async function batterySourceKey(source, expected) {
  const handle = await fs.open(source, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat({bigint:true});
    if (!sameFileStat(expected, stat)) return null;
    const cached = lastBatterySource;
    if (cached?.source === source && sameFileStat(cached.stat, stat)) return cached.key;
    const hash = createHash("sha256");
    let length = 0;
    for await (const chunk of handle.createReadStream({autoClose:false,end:Number(stat.size)-1})) {
      length += chunk.length;
      hash.update(chunk);
    }
    if (length !== Number(stat.size) || !sameFileStat(stat, await handle.stat({bigint:true}))) return null;
    const key = hash.digest("hex").slice(0,16);
    lastBatterySource = {source,stat,key};
    return key;
  } finally { await handle.close(); }
}

// Battery mode is opt-in and never transcodes while unplugged. Only reuse
// a local 24 fps copy whose content key matches the active source.
async function batteryProxy(dir, source) {
  try {
    const cache = path.join(path.dirname(dir), "media-cache");
    if (!(await fs.lstat(cache)).isDirectory()) return null;
    const stat = await fs.lstat(source,{bigint:true});
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_VIDEO_BYTES) return null;
    const entries = await fs.opendir(cache);
    const candidates = [];
    for await (const entry of entries) {
      if (!entry.isFile()) continue;
      const match = /^local-[a-f0-9]{16}-(\d+)-\d+-\d+x\d+-24fps\.mp4$/.exec(entry.name);
      if (match && match[1] === String(stat.size)) {
        candidates.push(entry.name);
        if (candidates.length > 512) return null;
      }
    }
    if (!candidates.length) return null;
    const key = await batterySourceKey(source, stat);
    if (!key) return null;
    const prefix = "local-"+key+"-"+stat.size+"-";
    const name = candidates.find(item=>item.startsWith(prefix));
    if (!name) return null;
    const result = await resolvePerformanceProxy({proxy:"media-cache/"+name},dir);
    const proxyStat = await fs.stat(result);
    if (!proxyStat.isFile() || proxyStat.size > MAX_VIDEO_BYTES || !await readVideoSignature(result,".mp4")) return null;
    return sameFileStat(stat, await fs.lstat(source,{bigint:true})) ? result : null;
  } catch { return null; }
}

export async function loadTheme(themeDir, preferenceOptions = {}) {
  const realThemeDir = await fs.realpath(themeDir);
  const themePath = path.join(realThemeDir, "theme.json");
  const themeText = await fs.readFile(themePath, "utf8");
  const raw = JSON.parse(themeText);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Theme root must be an object");
  }
  if (raw.schemaVersion !== 1) {
    throw new Error("Theme must use schemaVersion 1");
  }
  const image = normalizedText(raw.image, "image", null, 240);
  if (!image || path.isAbsolute(image)) throw new Error("Theme image must be a relative path");
  const imagePath = path.resolve(realThemeDir, image);
  const relativeImage = path.relative(realThemeDir, imagePath);
  if (!isContainedRelativePath(relativeImage)) {
    throw new Error("Theme image must remain inside the selected theme directory");
  }
  const rawMedia = raw.media && typeof raw.media === "object" && !Array.isArray(raw.media)
    ? raw.media : {};
  const streamUrl = normalizedLoopbackStreamUrl(rawMedia.streamUrl);
  const sceneStream = rawMedia.type === "scene";
  if (sceneStream !== Boolean(streamUrl)) {
    throw new Error("media.type scene and media.streamUrl must be used together");
  }
  if (sceneStream && (typeof rawMedia.codec !== "string" ||
      !/^avc1\.[0-9a-f]{6}$/.test(rawMedia.codec))) {
    throw new Error(
      "Scene streams require media.codec avc1.XXYYZZ as measured from the stream's avcC box",
    );
  }
  const wallpaperEngineReference = normalizeWallpaperEngineReference(rawMedia);
  const mediaFile = normalizedText(raw.image, "image", null, 240);
  if (!mediaFile || path.isAbsolute(mediaFile)) throw new Error("Theme media must be a relative path");
  const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp"]);
  const videoExtensions = new Set([".mp4", ".webm"]);
  const expectedRelativePath = wallpaperEngineReference?.relativePath;
  if (expectedRelativePath && path.normalize(mediaFile) !== expectedRelativePath) {
    throw new Error("Theme image must match media.relativePath for Wallpaper Engine media");
  }
  let sourceMediaPath;
  if (wallpaperEngineReference) {
    try {
      sourceMediaPath = await resolveWallpaperEngineMedia(wallpaperEngineReference);
    } catch (error) {
      // The Steam Workshop item can disappear after the theme was captured
      // (Steam uninstalled or the subscription removed). Fall back to the
      // managed media inside the theme directory; every containment check
      // below still applies to the fallback path.
      sourceMediaPath = path.resolve(realThemeDir, mediaFile);
      if (!isPathInside(realThemeDir, sourceMediaPath) || !await fileExists(sourceMediaPath)) {
        throw error;
      }
    }
  } else {
    sourceMediaPath = path.resolve(realThemeDir, mediaFile);
  }
  if (!wallpaperEngineReference && !isPathInside(realThemeDir, sourceMediaPath)) {
    throw new Error("Theme media must remain inside the selected theme directory");
  }
  const sourceExtension = path.extname(sourceMediaPath).toLowerCase();
  if (!imageExtensions.has(sourceExtension) && !videoExtensions.has(sourceExtension)) {
    throw new Error(`Unsupported theme media format: ${sourceExtension || "missing"}`);
  }
  if (wallpaperEngineReference && sceneStream) {
    throw new Error("Scene stream previews must be copied into the managed theme directory");
  }
  if (wallpaperEngineReference && !videoExtensions.has(sourceExtension)) {
    throw new Error("Wallpaper Engine direct references only support MP4 or WebM video media");
  }
  const preferences = { preferencesPath: themePreferencesPath("win32"), ...preferenceOptions };
  const performanceMode = await readPerformanceMode(preferences);
  const original = await fs.realpath(sourceMediaPath);
  if (!wallpaperEngineReference && !isPathInside(realThemeDir, original)) {
    throw new Error("Theme media cannot escape through a link or junction");
  }
  // Only the local manager's active video can opt into the sibling cache.
  // Imported themes cannot select a local file via their manifest.
  const localProxy = !wallpaperEngineReference && videoExtensions.has(sourceExtension) &&
    path.resolve(realThemeDir) === path.join(path.dirname(preferences.preferencesPath), "active-theme") &&
    typeof rawMedia.proxy === "string" &&
    /^media-cache\/local-[a-f0-9]{16}-\d+-\d+-\d+x\d+-(30|24)fps\.mp4$/.test(rawMedia.proxy);
  let realMediaPath = original;
  if ((wallpaperEngineReference || localProxy) && rawMedia.proxy) {
    const matchesMode = performanceMode === "smooth"
      ? /-(?:1080p|\d+x\d+)\.mp4$/i.test(rawMedia.proxy)
      : rawMedia.proxy.endsWith(performanceMode === "balanced" ? "-30fps.mp4" : "-24fps.mp4");
    try {
      const proxy = await resolvePerformanceProxy(rawMedia, realThemeDir);
      if (proxy && matchesMode) {
        // A partial or corrupt cached file must never block the original.
        const stat = await fs.stat(proxy);
        if (stat.isFile() && stat.size > 0 && stat.size <= MAX_VIDEO_BYTES) {
          const mime = await readVideoSignature(proxy, path.extname(proxy).toLowerCase()).catch(() => null);
          if (mime) realMediaPath = proxy;
        }
      }
    } catch (error) {
      // A cleared cache must not make the original wallpaper unavailable.
      if (error.code !== "ENOENT") throw error;
    }
  }
  if (preferenceOptions.onBattery && !wallpaperEngineReference && videoExtensions.has(sourceExtension) &&
      realThemeDir === path.join(path.dirname(preferences.preferencesPath),"active-theme") &&
      performanceMode !== "saver") {
    realMediaPath = await batteryProxy(realThemeDir,original) || realMediaPath;
  }
  const extension = path.extname(realMediaPath).toLowerCase();
  const sourceMediaType = videoExtensions.has(extension) ? "video" : "image";
  const inferredMediaType = sceneStream ? "stream" : sourceMediaType;
  const requestedMediaType = normalizedChoice(
    rawMedia.type,
    "media.type",
    new Set(["image", "video", "scene"]),
    sourceMediaType,
  );
  if ((!sceneStream && requestedMediaType !== sourceMediaType) ||
      (sceneStream && sourceMediaType !== "image")) {
    throw new Error(`Theme media type ${requestedMediaType} does not match ${extension}`);
  }
  const playbackRate = rawMedia.playbackRate === null || rawMedia.playbackRate === undefined
    ? 1 : Number(rawMedia.playbackRate);
  if (!Number.isFinite(playbackRate) || playbackRate < 0.25 || playbackRate > 2) {
    throw new Error("media.playbackRate must be between 0.25 and 2");
  }
  const opacity = rawMedia.opacity === null || rawMedia.opacity === undefined
    ? 1 : Number(rawMedia.opacity);
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    throw new Error("media.opacity must be between 0 and 1");
  }
  const art = raw.art && typeof raw.art === "object" && !Array.isArray(raw.art) ? raw.art : {};
  const palette = raw.palette && typeof raw.palette === "object" && !Array.isArray(raw.palette)
    ? { ...raw.palette } : {};
  const legacyColors = raw.colors && typeof raw.colors === "object" && !Array.isArray(raw.colors)
    ? raw.colors : {};
  if (palette.accent === undefined && legacyColors.accent !== undefined) {
    // macOS Theme v1 packs name this field `colors`; Windows renders the same value as `palette`.
    palette.accent = legacyColors.accent;
  } else if (typeof palette.accent === "string" && typeof legacyColors.accent === "string"
    && palette.accent.trim() !== legacyColors.accent.trim()) {
    throw new Error("Theme palette.accent conflicts with colors.accent");
  }
  const rawColors = raw.colors && typeof raw.colors === "object" && !Array.isArray(raw.colors)
    ? raw.colors : null;
  const colorKeys = [
    "background", "panel", "panelAlt", "accent", "accentAlt", "secondary",
    "highlight", "text", "muted", "line",
  ];
  const colors = {
    background: normalizeThemeColor(rawColors?.background, "#071116"),
    panel: normalizeThemeColor(rawColors?.panel, "#0b1a20"),
    panelAlt: normalizeThemeColor(rawColors?.panelAlt, "#10272c"),
    accent: normalizeThemeColor(rawColors?.accent, "#7cff46"),
    accentAlt: normalizeThemeColor(rawColors?.accentAlt, "#b8ff3d"),
    secondary: normalizeThemeColor(rawColors?.secondary, "#36d7e8"),
    highlight: normalizeThemeColor(rawColors?.highlight, "#642a8c"),
    text: normalizeThemeColor(rawColors?.text, "#e9fff1"),
    muted: normalizeThemeColor(rawColors?.muted, "#9ebdb3"),
    line: normalizeThemeColor(rawColors?.line, "rgba(124, 255, 70, .28)"),
  };
  let themeAccent = null;
  if (typeof palette.accent === "string" && palette.accent.trim()) {
    themeAccent = palette.accent.trim();
    if (!/^(?:#[\da-f]{3,8}|(?:rgb|hsl|oklch|oklab)\([^;{}]{1,96}\))$/i.test(themeAccent)) {
      throw new Error("palette.accent is not a supported CSS color");
    }
  }
  const theme = {
    schemaVersion: 1,
    id: normalizeThemeText(raw.id, "custom", 80, "id", themePath),
    name: normalizeThemeText(raw.name, "Codex Dream Skin", 80, "name", themePath),
    brandSubtitle: normalizeThemeText(raw.brandSubtitle, "CODEX DREAM SKIN", 120, "brandSubtitle", themePath),
    tagline: normalizeThemeText(raw.tagline, "Make something wonderful.", 120, "tagline", themePath),
    projectPrefix: normalizeThemeText(raw.projectPrefix, "选择项目 · ", 120, "projectPrefix", themePath),
    projectLabel: normalizeThemeText(raw.projectLabel, "◉  选择项目", 120, "projectLabel", themePath),
    statusText: normalizeThemeText(raw.statusText, "DREAM SKIN ONLINE", 120, "statusText", themePath),
    quote: normalizeThemeText(raw.quote, "MAKE SOMETHING WONDERFUL", 120, "quote", themePath),
    image: mediaFile,
    appearance: normalizedChoice(raw.appearance, "appearance", THEME_CHOICES.appearance, "none"),
    ui: normalizedChoice(raw.ui, "ui", THEME_CHOICES.ui, "wallpaper-only"),
    wallpaperFraming: normalizeWallpaperFraming(raw.wallpaperFraming),
    art: {
      focusX: normalizedUnit(art.focusX, "art.focusX"),
      focusY: normalizedUnit(art.focusY, "art.focusY"),
      safeArea: normalizedChoice(art.safeArea, "art.safeArea", THEME_CHOICES.safeArea, "auto"),
      taskMode: normalizedChoice(art.taskMode, "art.taskMode", THEME_CHOICES.taskMode, "auto"),
    },
    ...(themeAccent ? { palette: { accent: themeAccent } } : {}),
    media: {
      type: sceneStream ? "video" : inferredMediaType,
      playbackRate,
      opacity,
    },
    colorMode: rawColors ? "explicit" : "auto",
    explicitColorKeys: rawColors ? colorKeys.filter((key) => Object.hasOwn(rawColors, key)) : [],
    colors,
  };
  if (sceneStream) {
    theme.media.streamUrl = streamUrl;
    // The theme's codec was measured from the stream's avcC box when the
    // scene theme was written; pass it through instead of assuming a constant.
    theme.media.codec = rawMedia.codec;
  }
  if (wallpaperEngineReference) {
    theme.media.source = "wallpaper-engine-local";
  }
  const userTransparency = await readThemeTransparency(theme.id, preferences);
  theme.performanceMode = performanceMode;
  if (userTransparency !== undefined) theme.userTransparency = userTransparency;
  const [themeStat, mediaStat, safeCss] = await Promise.all([
    fs.stat(themePath),
    fs.stat(realMediaPath),
    loadSafeCss(realThemeDir),
  ]);
  if (!mediaStat.isFile()) throw new Error("Theme media is not a file");
  if (mediaStat.size < 1) throw new Error("Theme media cannot be empty");
  // Keep the artwork identity stable across a settings-only edit. For local
  // videos use file identity and change times, not a full re-read on every audit.
  const mediaHash = createHash("sha256");
  let mediaBytes = null;
  let mediaMime = null;
  let artMime = null;
  if (sourceMediaType === "image") {
    if (mediaStat.size > MAX_ART_BYTES) {
      throw new Error(`Theme image exceeds the ${MAX_ART_BYTES / 1024 / 1024} MB limit`);
    }
    mediaBytes = await fs.readFile(realMediaPath);
    if (mediaBytes.length < 1 || mediaBytes.length > MAX_ART_BYTES) {
      throw new Error(`Theme image must be between 1 byte and ${MAX_ART_BYTES / 1024 / 1024} MB`);
    }
    const artMetadata = readImageMetadata(mediaBytes, extension);
    if (!artMetadata) {
      throw new Error("Theme image metadata is invalid or exceeds the 16384px / 50MP safety limit");
    }
    theme.artMetadata = artMetadata;
    artMime = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg"
      : extension === ".webp" ? "image/webp" : "image/png";
    mediaMime = sceneStream ? "video/mp4" : artMime;
    mediaHash.update(mediaBytes);
  } else {
    if (mediaStat.size > MAX_VIDEO_BYTES) {
      throw new Error(`Theme video exceeds the ${MAX_VIDEO_BYTES / 1024 / 1024} MB limit`);
    }
    mediaMime = await readVideoSignature(realMediaPath, extension);
    theme.artMetadata = { ratio: 16 / 9 };
    mediaHash.update(videoFileKey(mediaStat));
  }
  theme.media.mime = mediaMime;
  theme.media.size = mediaStat.size;
  const mediaIdentity = mediaHash.digest("hex");
  if (inferredMediaType === "image" &&
      realThemeDir === path.join(path.dirname(preferences.preferencesPath),"active-theme")) {
    const partner = await darkCompanion(path.dirname(realThemeDir),mediaIdentity);
    if (partner) theme.darkCompanion = partner;
  }
  const fingerprintHash = createHash("sha256").update(themeText, "utf8").update("\0")
    .update(mediaIdentity)
    .update(theme.darkCompanion || "")
    .update(JSON.stringify({ userTransparency: theme.userTransparency, performanceMode }))
    .update("\0")
    .update(safeCss?.source ?? "");
  const fingerprint = fingerprintHash.digest("hex");
  return {
    theme,
    themePath,
    imagePath: realMediaPath,
    mediaPath: realMediaPath,
    imageBytes: sourceMediaType === "image" ? mediaBytes : null,
    safeCss: safeCss?.source ?? "",
    safeCssRuntime: safeCss?.runtimeSource ?? "",
    safeCssPath: safeCss?.path ?? null,
    safeCssStatus: safeCss ? "validated" : "none",
    mediaBytes,
    artMime,
    mediaMime,
    mediaSize: mediaStat.size,
    mediaType: inferredMediaType,
    mediaStreamUrl: streamUrl,
    fingerprint,
    mediaIdentity,
    sourceStamp: `${themeStat.size}:${themeStat.mtimeMs}:${mediaStat.size}:${mediaStat.mtimeMs}:` +
      (safeCss ? `${safeCss.stat.size}:${safeCss.stat.mtimeMs}` : "none"),
  };
}

export async function loadPayload(themeDir = path.join(root, "assets"), candidateTheme = null) {
  const loadedTheme = candidateTheme ?? await loadTheme(themeDir);
  const [css, template] = await Promise.all([
    fs.readFile(path.join(root, "assets", "dream-skin.css"), "utf8"),
    fs.readFile(path.join(root, "assets", "renderer-inject.js"), "utf8"),
  ]);
  const combinedCss = loadedTheme.safeCssRuntime
    ? `${css}\n${loadedTheme.safeCssRuntime}\n` : css;
  // Static image themes ship their wallpaper as the CSS art layer. Scene
  // stream themes must NOT: the staged poster can be a placeholder (it has
  // shipped as the bundled reference portrait), and painting it on the body
  // replaces Codex's own loading page with an unrelated picture until the
  // video layer attaches. Streams carry the wallpaper through
  // #codex-dream-skin-media; runtime poster transport still swaps in a real
  // captured frame if the video element is ever reclaimed.
  const isImageArt = loadedTheme.mediaType === "image" && Boolean(loadedTheme.imageBytes);
  const artDataUrl = isImageArt
    ? `data:${loadedTheme.artMime ?? "image/png"};base64,${loadedTheme.imageBytes.toString("base64")}`
    : "";
  const styleRevision = createHash("sha256").update(combinedCss).digest("hex").slice(0, 20);
  loadedTheme.theme.artKey = loadedTheme.mediaIdentity.slice(0, 20);
  if (posterTransport) {
    loadedTheme.theme.media = { ...(loadedTheme.theme.media || {}), transport: "poster" };
  }
  const revision = createHash("sha256")
    .update(SKIN_VERSION)
    .update(combinedCss)
    .update(template)
    .update(JSON.stringify(loadedTheme.theme))
    .digest("hex")
    .slice(0, 20);
  // Every replacement uses a function so String.prototype.replace never
  // interprets $$, $&, $` or $' inside the substituted JSON. Theme text is
  // user-controlled (theme.json legitimately allows "$"), and a literal-string
  // replacement would splice the template source back into the payload -- a
  // stray "$`" produced a SyntaxError, while "$&"/"$$" silently corrupted the
  // theme name. Verified compat-profile overrides (if any landed before this
  // build) are folded in first via the same function-replacement discipline.
  const payload = applyCompatOverridesToTemplate(template, compatSelectorOverrides)
    .replace("__DREAM_SKIN_CSS_JSON__", () => JSON.stringify(combinedCss))
    .replace("__DREAM_SKIN_ART_JSON__", () => JSON.stringify(artDataUrl))
    .replace("__DREAM_SKIN_THEME_JSON__", () => JSON.stringify(loadedTheme.theme))
    .replace("__DREAM_SKIN_VERSION_JSON__", () => JSON.stringify(SKIN_VERSION))
    .replace("__DREAM_SKIN_STYLE_REVISION_JSON__", () => JSON.stringify(styleRevision))
    .replace("__DREAM_SKIN_PAYLOAD_REVISION_JSON__", () => JSON.stringify(revision));
  // Defence in depth for every caller, not just --check-payload: a template
  // splice leaves an unreplaced placeholder token behind and usually breaks the
  // syntax outright, so refuse to hand a corrupted script to the renderer.
  if (/__DREAM_SKIN_[A-Z0-9_]+_JSON__/.test(payload)) {
    throw new Error("Payload placeholders were not fully replaced");
  }
  try {
    // Compile-only: this parses the payload and discards the result. It never
    // runs the renderer script here.
    new Function(payload);
  } catch (error) {
    throw new Error(`Payload failed to parse as JavaScript: ${error.message}`);
  }
  const { imageBytes: _imageBytes, mediaBytes: _mediaBytes, ...themeState } = loadedTheme;
  return { ...themeState, payload, revision, styleRevision };
}

export function isOpacityOnlyThemeChange(previous, next) {
  if (!previous || !next ||
      previous.mediaIdentity !== next.mediaIdentity ||
      previous.styleRevision !== next.styleRevision ||
      previous.mediaPath !== next.mediaPath ||
      previous.mediaType !== next.mediaType ||
      previous.mediaMime !== next.mediaMime ||
      previous.mediaSize !== next.mediaSize) return false;
  const withoutOpacity = (theme) => {
    const comparable = structuredClone(theme);
    if (comparable.media) delete comparable.media.opacity;
    return comparable;
  };
  return JSON.stringify(withoutOpacity(previous.theme)) === JSON.stringify(withoutOpacity(next.theme)) &&
    previous.theme?.media?.opacity !== next.theme?.media?.opacity;
}

async function fileExists(filePath) {
  if (!filePath) return false;
  try {
    return (await fs.stat(filePath)).isFile();
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function readThemeSourceStamp(loadedTheme) {
  const [themeStat, imageStat, cssStat] = await Promise.all([
    fs.stat(loadedTheme.themePath),
    fs.stat(loadedTheme.mediaPath ?? loadedTheme.imagePath),
    fs.stat(path.join(path.dirname(loadedTheme.themePath), "theme.css")).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    }),
  ]);
  return `${themeStat.size}:${themeStat.mtimeMs}:${imageStat.size}:${imageStat.mtimeMs}:` +
    (cssStat ? `${cssStat.size}:${cssStat.mtimeMs}` : "none");
}

async function probeSession(session) {
  return session.evaluate(`(() => {
    const initialRoute = new URLSearchParams(String(location.search || ''))
      .get('initialRoute') || '';
    const pathname = String(location.pathname || '');
    const excludedPetSurface = location.protocol === 'app:' && (
      pathname.endsWith('/avatar-overlay-composition-surface.html') ||
      initialRoute === '/avatar-overlay' || initialRoute.startsWith('/avatar-overlay/')
    );
    const genericCodexSurface = () => {
      if (location.protocol !== 'app:') return false;
      const main = document.querySelector('main, [role="main"]');
      const input = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
      const branded = Boolean(document.querySelector(
        ${stableTestidLiteral("app-shell-header-context-menu-surface")},
      ));
      return Boolean(main && input && branded);
    };
    const markers = {
      shell: Boolean(document.querySelector(${selectorLiteral("shell-main")})),
      sidebar: Boolean(document.querySelector(${selectorLiteral("left-panel")})),
      composer: Boolean(document.querySelector(${selectorLiteral("composer-chrome")})),
      main: Boolean(document.querySelector(${selectorLiteral("home-route")})),
      generic: genericCodexSurface(),
    };
    const settings = Boolean(document.querySelector(${selectorLiteral("settings-panel")})) ||
      Boolean(document.querySelector(${selectorLiteral("appearance-radio")})) ||
      Boolean(document.querySelector(${stableTestidLiteral("theme-preview")}));
    return {
      markers,
      excludedPetSurface,
      codex: !excludedPetSurface && location.protocol === 'app:' &&
        ((markers.shell && markers.sidebar) || settings || markers.main || markers.generic),
    };
  })()`);
}

async function waitForCodexProbe(session, timeoutMs = 1800) {
  const deadline = Date.now() + timeoutMs;
  let probe = null;
  while (Date.now() < deadline) {
    try {
      probe = await probeSession(session);
      if (probe?.codex) return probe;
    } catch {
      // The renderer may be between documents while the early payload waits.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return probe;
}

async function connectTarget(target, port) {
  return new CdpSession(target, port).open();
}

function unavailableNativeWindow(error) {
  const message = String(error?.message ?? "");
  const cdpCode = Number(error?.cdpCode);
  const withoutCode = message.replace(/\s*\(-?\d+\)\s*$/, "").trim();
  const domainUnsupported = cdpCode === -32601
    || /\(-32601\)\s*$/.test(message)
    || /^method(?: ['"]Browser\.getWindowForTarget['"])? not found$/i.test(withoutCode)
    || /^['"]?Browser\.getWindowForTarget['"]? (?:wasn't|was not) found$/i.test(withoutCode);
  // Codex 26.721.x (Chrome/150) answers -32000 "Browser window not found" for
  // the app's real, focused, on-screen window -- verified live via CDP: the
  // error is identical before and after actually activating the window, while
  // documentVisibility correctly flips hidden -> visible. The domain exists but
  // this build never resolves a window for our target, so -32000 is exactly as
  // uninformative here as -32601 elsewhere. Treat both the same way and lean on
  // documentVisible, which stays a hard requirement in windowPass below, as the
  // real visibility signal. Matches macOS classifyNativeWindowError. See #256.
  const windowNotFound = cdpCode === -32000
    || /\(-32000\)\s*$/.test(message)
    || /^browser window not found$/i.test(withoutCode)
    || /^no window with given target found$/i.test(withoutCode);
  return {
    pass: false,
    bound: false,
    unsupported: domainUnsupported || windowNotFound,
    reason: domainUnsupported ? "browser-window-api-unavailable"
      : windowNotFound ? "browser-window-not-found"
      : "target-window-unavailable",
  };
}

export async function inspectTargetWindow(session, targetId) {
  if (typeof targetId !== "string" || !BROWSER_ID_PATTERN.test(targetId)) {
    return { pass: false, bound: false, reason: "invalid-target-id" };
  }

  let binding;
  try {
    binding = await session.send("Browser.getWindowForTarget", { targetId });
  } catch (error) {
    return unavailableNativeWindow(error);
  }
  if (!Number.isInteger(binding?.windowId) || binding.windowId <= 0) {
    return { pass: false, bound: false, reason: "invalid-window-binding" };
  }

  let latest;
  try {
    latest = await session.send("Browser.getWindowBounds", { windowId: binding.windowId });
  } catch (error) {
    return unavailableNativeWindow(error);
  }
  const bounds = { ...(binding.bounds ?? {}), ...(latest?.bounds ?? {}) };
  const state = typeof bounds.windowState === "string" ? bounds.windowState : null;
  const width = Number.isFinite(bounds.width) ? Number(bounds.width) : null;
  const height = Number.isFinite(bounds.height) ? Number(bounds.height) : null;
  const statePass = VISIBLE_WINDOW_STATES.has(state);
  const boundsPass = width !== null && height !== null &&
    width >= MIN_RENDERER_VIEWPORT_WIDTH && height >= MIN_RENDERER_VIEWPORT_HEIGHT;
  return {
    pass: statePass && boundsPass,
    bound: true,
    windowId: binding.windowId,
    state,
    width,
    height,
    reason: !statePass ? "window-not-visible" : !boundsPass ? "window-bounds-too-small" : null,
  };
}

async function connectCodexTargets(port, timeoutMs, expectedBrowserId) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const targets = await listAppTargets(port, expectedBrowserId);
      const connected = [];
      for (const target of targets) {
        let session;
        try {
          session = await connectTarget(target, port);
          const probe = await probeSession(session);
          if (probe?.codex) connected.push({ target, session, probe });
          else {
            if (probe?.excludedPetSurface && !await cleanupExcludedSurface(session)) {
              throw new Error("Excluded Pet surface cleanup did not verify");
            }
            session.close();
          }
        } catch (error) {
          session?.close();
          lastError = error;
        }
      }
      if (connected.length) return connected;
      lastError = new Error("No page matched the expected Codex shell markers");
    } catch (error) {
      if (error instanceof CdpIdentityMismatchError) throw error;
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`No verified Codex renderer on 127.0.0.1:${port}: ${lastError?.message ?? "timed out"}`);
}

const VIDEO_TRANSFER_BEGIN = `function(mime, size) {
  return this === window.__CODEX_DREAM_SKIN_STATE__ && this.beginMedia({ mime, size }) === true;
}`;
const VIDEO_TRANSFER_APPEND = `function(encoded) {
  return this === window.__CODEX_DREAM_SKIN_STATE__ && this.appendMedia(encoded) === true;
}`;
const VIDEO_TRANSFER_COMMIT = `function() {
  return this === window.__CODEX_DREAM_SKIN_STATE__ && this.commitMedia() === true;
}`;

function releaseRuntimeObject(session, objectId) {
  // Cleanup must not add another timeout to an already failing transfer.
  try {
    void session.send("Runtime.releaseObject", { objectId }).catch(() => {});
  } catch {}
}

function callRuntimeFunction(session, objectId, functionDeclaration, values = []) {
  return session.send("Runtime.callFunctionOn", {
    objectId,
    functionDeclaration,
    arguments: values.map((value) => ({ value })),
    awaitPromise: true,
    returnByValue: true,
    userGesture: false,
  });
}

async function beginRuntimeVideoTransfer(session, mediaMime, mediaSize) {
  if (typeof session.send !== "function") return null;
  // Anchor callFunctionOn to the same default main-world context as evaluate.
  // The first invoke happens before any media state is written, so an old
  // protocol can still choose one compatible transport for the whole upload.
  const response = await session.send("Runtime.evaluate", {
    expression: "window.__CODEX_DREAM_SKIN_STATE__",
    awaitPromise: true,
    returnByValue: false,
    userGesture: false,
  });
  const objectId = checkedRendererResult(response)?.objectId;
  if (typeof objectId !== "string" || !objectId) throw new Error("Renderer transfer context unavailable");
  let start;
  try {
    start = await callRuntimeFunction(
      session, objectId, VIDEO_TRANSFER_BEGIN, [mediaMime, mediaSize],
    );
  } catch (error) {
    releaseRuntimeObject(session, objectId);
    if (error?.cdpCode === -32601) return null;
    throw error;
  }
  try {
    const began = checkedRendererResult(start)?.value;
    if (began !== true) throw new Error("Renderer rejected the video transfer");
  } catch (error) {
    releaseRuntimeObject(session, objectId);
    throw error;
  }
  return {
    async append(encoded) {
      const result = await callRuntimeFunction(session, objectId, VIDEO_TRANSFER_APPEND, [encoded]);
      return checkedRendererResult(result)?.value;
    },
    async commit() {
      const result = await callRuntimeFunction(session, objectId, VIDEO_TRANSFER_COMMIT);
      return checkedRendererResult(result)?.value;
    },
    release: () => releaseRuntimeObject(session, objectId),
  };
}

// Only a validated, unchanged file selected by loadTheme may use this path.
// The temporary input never joins the page or touches the user's composer.
async function prepareNativeVideo(session, payload, stat) {
  if (!payload.revision || !payload.mediaIdentity || typeof session.send !== "function") return null;
  const { mediaPath, mediaMime, mediaSize, revision } = payload;
  if (videoFileIdentity(stat) !== payload.mediaIdentity || !path.isAbsolute(mediaPath) ||
      await fs.realpath(mediaPath) !== mediaPath) {
    throw new Error("Theme video changed before transfer");
  }
  const input = checkedRendererResult(await session.send("Runtime.evaluate", {
    expression: `(() => {
      const state = window.__CODEX_DREAM_SKIN_STATE__;
      if (location.protocol !== "app:" || window.top !== window ||
          state?.revision !== ${JSON.stringify(revision)} ||
          state.config?.mediaType !== "video" || state.config.streamUrl ||
          state.config.mediaSize !== ${mediaSize} || state.config.mediaMime !== ${JSON.stringify(mediaMime)}) {
        throw Error("Wallpaper document changed before transfer");
      }
      if (typeof TransformStream !== "function" || typeof File.prototype.stream !== "function") return null;
      const input = document.createElement("input");
      input.type = "file";
      return input;
    })()`,
    returnByValue: false, userGesture: false,
  }));
  if (input?.subtype === "null") return null;
  const objectId = input?.objectId;
  if (!objectId) throw new Error("Video file input unavailable");
  try {
    try {
      await session.send("DOM.setFileInputFiles", { objectId, files: [mediaPath] });
    } catch (error) {
      // Unsupported command or objectId parameter. No media state changed.
      if (error?.cdpCode === -32601 || error?.cdpCode === -32602) return null;
      throw new Error("Could not attach the validated wallpaper file");
    }
    // A raw File or slice can still depend on the staged path, which may be
    // replaced during a theme change. Consume it before publishing the Blob.
    const pending = session.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: `async function(size, mime) {
        const file = this.files?.[0];
        if (this.isConnected || this.files?.length !== 1 || file.size !== size) throw Error("Invalid video source");
        this.value = "";
        const bytes = file.stream().pipeThrough(new TransformStream());
        const data = await new Response(bytes).blob();
        if (data.size !== size) throw Error("Incomplete video snapshot");
        return data.slice(0, size, mime);
      }`,
      arguments: [{ value: mediaSize }, { value: mediaMime }],
      awaitPromise: true, returnByValue: false, userGesture: false,
    });
    // A missing method cannot have executed the snapshot function. Never
    // retry timeouts, failed reads or an ambiguous install.
    const reply = await pending.catch((error) => {
      if (error?.cdpCode === -32601) return null;
      throw error;
    });
    if (reply === null) return null;
    const snapshot = checkedRendererResult(reply)?.objectId;
    if (!snapshot) throw new Error("Video file snapshot unavailable");
    try {
      if (videoFileIdentity(await fs.stat(mediaPath)) !== payload.mediaIdentity) {
        throw new Error("Theme video changed during transfer");
      }
      const result = await callRuntimeFunction(session, snapshot,
        `function(revision) {
          const state = window.__CODEX_DREAM_SKIN_STATE__;
          return state?.revision === revision && state.installVideoBlob(this) === true;
        }`, [revision]);
      if (checkedRendererResult(result)?.value !== true) throw new Error("Renderer rejected the video snapshot");
      return { bytes: mediaSize, chunks: 1 };
    } finally {
      releaseRuntimeObject(session, snapshot);
    }
  } finally {
    releaseRuntimeObject(session, objectId);
  }
}

export async function transferVideoToSession(session, loadedPayload) {
  if (!loadedPayload?.mediaPath ||
      (loadedPayload.mediaType && loadedPayload.mediaType !== "video")) {
    throw new Error("Video transfer requires a loaded video theme");
  }
  observeDecoder(session);
  const mediaPath = loadedPayload.mediaPath;
  const mediaMime = loadedPayload.mediaMime;
  const mediaSize = loadedPayload.mediaSize;
  if (!["video/mp4", "video/webm"].includes(mediaMime) ||
      !Number.isSafeInteger(mediaSize) || mediaSize < 1 || mediaSize > MAX_VIDEO_BYTES) {
    throw new Error("Video transfer metadata is invalid");
  }
  const stat = await fs.stat(mediaPath);
  if (!stat.isFile() || stat.size !== mediaSize) {
    throw new Error("Theme video changed before transfer completed");
  }
  const stateExpression = "window.__CODEX_DREAM_SKIN_STATE__";
  const snapshot = await prepareNativeVideo(session, loadedPayload, stat);
  if (snapshot) return snapshot;
  let runtime = null;
  try {
    runtime = await beginRuntimeVideoTransfer(session, mediaMime, mediaSize);
    const began = runtime
      ? true
      : await session.evaluate(
        `${stateExpression}?.beginMedia(${JSON.stringify({ mime: mediaMime, size: mediaSize })}) === true`,
      );
    if (began !== true) throw new Error("Renderer rejected the video transfer");
    const handle = await fs.open(mediaPath, "r");
    let offset = 0;
    let chunks = 0;
    try {
      const buffer = Buffer.alloc(VIDEO_CHUNK_BYTES);
      while (offset < mediaSize) {
        const length = Math.min(buffer.length, mediaSize - offset);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        if (bytesRead < 1) throw new Error("Theme video ended during transfer");
        const encoded = buffer.subarray(0, bytesRead).toString("base64");
        const accepted = runtime
          ? await runtime.append(encoded)
          : await session.evaluate(`${stateExpression}?.appendMedia(${JSON.stringify(encoded)}) === true`);
        if (accepted !== true) throw new Error("Renderer rejected a video transfer chunk");
        offset += bytesRead;
        chunks += 1;
      }
    } finally {
      await handle.close();
    }
    const completedStat = await fs.stat(mediaPath);
    if (!completedStat.isFile() || completedStat.size !== stat.size ||
        completedStat.mtimeMs !== stat.mtimeMs) {
      throw new Error("Theme video changed during transfer");
    }
    const committed = runtime
      ? await runtime.commit()
      : await session.evaluate(`${stateExpression}?.commitMedia() === true`);
    if (committed !== true) throw new Error("Renderer rejected the completed video transfer");
    return { bytes: offset, chunks };
  } finally {
    runtime?.release();
  }
}

export async function setOpacityOnSession(session, value, previousRevision = null, nextRevision = null) {
  const opacity = normalizedUnit(value, "media.opacity");
  if (opacity === null) throw new Error("media.opacity must be a number between 0 and 1");
  const applied = await session.evaluate(`(() => {
    const requested = ${JSON.stringify(opacity)};
    const state = window.__CODEX_DREAM_SKIN_STATE__;
    const expected = ${JSON.stringify(previousRevision)};
    if (expected && state?.revision !== expected) return null;
    const actual = state?.setWallpaperReveal?.(requested);
    if (!Number.isFinite(actual) || Math.abs(actual - requested) >= 0.000001) return false;
    state.revision = ${JSON.stringify(nextRevision)} ?? state.revision;
    return true;
  })()`);
  if (applied === null && previousRevision) return null; // Navigation replaced the renderer.
  if (!applied) throw new Error("Renderer rejected the wallpaper reveal update");
  return opacity;
}

export async function setStreamCspBypass(session, enabled) {
  const requested = enabled === true;
  if (session.dreamSkinStreamCspBypass === requested) return requested;
  await session.send("Page.setBypassCSP", { enabled: requested });
  session.dreamSkinStreamCspBypass = requested;
  // Re-enabling the bypass needs one more reload to reach the live document,
  // so the once-per-session reload marker resets with the bypass.
  if (!requested) session.dreamSkinStreamCspReloaded = false;
  return requested;
}

async function reloadForStreamCspBypass(session, streamEnabled, streamUrl) {
  // Chromium only applies Page.setBypassCSP to documents loaded after the
  // flag flips; the live document keeps its original CSP and still rejects
  // the loopback stream (measured on Codex 26.1103). Reload once per session
  // when a reinjection fallback is attached — the load fallback and the
  // registered early script reapply the theme on the next document. The
  // per-session marker prevents reload loops.
  if (!streamEnabled || session.dreamSkinStreamCspReloaded ||
      !session.dreamSkinStreamReinjectOnLoad) {
    return false;
  }
  // Documents born after a reload (or attached before load with the bypass
  // already set) can fetch the loopback stream; reloading those merely
  // flashes the UI on every theme re-apply. Probe first, reload only when
  // the live document is actually blocked.
  if (streamUrl) {
    try {
      const allowed = await session.evaluate(
        `(async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          try {
            await fetch(${JSON.stringify(streamUrl)}, { cache: 'no-store', signal: controller.signal });
            clearTimeout(timer);
            return true;
          } catch (error) {
            clearTimeout(timer);
            return error && error.name === 'AbortError';
          }
        })()`,
        { awaitPromise: true },
      );
      if (allowed === true) {
        session.dreamSkinStreamCspReloaded = true;
        return false;
      }
    } catch {
      // Probe failures fall through to the reload path.
    }
  }
  session.dreamSkinStreamCspReloaded = true;
  try {
    await session.send("Page.reload", { ignoreCache: false });
    console.log("[dream-skin] reloaded target once so the stream CSP bypass takes effect");
  } catch (error) {
    console.error(`[dream-skin] stream CSP reload failed: ${error.message}`);
  }
  return true;
}

export async function applyToSession(session, loadedPayload, opacityBaseRevision = null) {
  if (opacityBaseRevision && await setOpacityOnSession(session, loadedPayload.theme.media.opacity,
      opacityBaseRevision, loadedPayload.revision) !== null) return;
  const streamEnabled = Boolean(loadedPayload.mediaStreamUrl);
  await setStreamCspBypass(session, streamEnabled);
  if (await reloadForStreamCspBypass(session, streamEnabled, loadedPayload.mediaStreamUrl)) {
    // The bypass only reaches the next document; yield this pass and let the
    // load fallback plus the registered early script reapply the theme.
    return { reloaded: true };
  }
  try {
    const result = await session.evaluate(loadedPayload.payload);
    if (loadedPayload.mediaType === "video" && !streamEnabled) {
      await transferVideoToSession(session, loadedPayload);
    }
    return result;
  } catch (error) {
    if (streamEnabled) {
      await setStreamCspBypass(session, false).catch(() => {});
    }
    throw error;
  }
}

export function earlyPayloadFor(payload, revision) {
  return `(() => {
    const generationKey = "__CODEX_DREAM_SKIN_EARLY_GENERATION__";
    const appliedKey = "__CODEX_DREAM_SKIN_EARLY_APPLIED__";
    const generation = ${JSON.stringify(revision)};
    window[generationKey] = generation;
    let bootstrapTimer = null;
    let timeout = null;
    const stop = () => {
      if (bootstrapTimer) clearInterval(bootstrapTimer);
      bootstrapTimer = null;
      if (timeout) clearTimeout(timeout);
      timeout = null;
    };
    const hasCodexSurface = () => {
      if (location.protocol !== "app:") return false;
      const shell = document.querySelector(${selectorLiteral("shell-main")});
      const sidebar = document.querySelector(${selectorLiteral("left-panel")});
      const main = document.querySelector(${selectorLiteral("home-route")});
      const settings = document.querySelector(${selectorLiteral("settings-panel")}) ||
        document.querySelector(${selectorLiteral("appearance-radio")}) ||
        document.querySelector(${stableTestidLiteral("theme-preview")});
      const genericMain = document.querySelector('main, [role="main"]');
      const genericInput = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
      const branded = Boolean(document.querySelector(
        ${stableTestidLiteral("app-shell-header-context-menu-surface")},
      ));
      return Boolean((shell && sidebar) || settings || main ||
        (genericMain && genericInput && branded));
    };
    const install = () => {
      if (window[generationKey] !== generation) { stop(); return true; }
      const root = document.documentElement;
      // The shared renderer can install against documentElement before body is
      // committed; requiring body here would create a visible unskinned first
      // frame on cold navigation.
      if (!root || !hasCodexSurface()) return false;
      stop();
      ${payload};
      window[appliedKey] = generation;
      return true;
    };
    if (install()) return;
    document.addEventListener?.("DOMContentLoaded", install, { once: true });
    bootstrapTimer = setInterval(install, 250);
    timeout = setTimeout(stop, 10000);
  })()`;
}

async function registerEarlyPayload(session, payload, revision) {
  const result = await session.send("Page.addScriptToEvaluateOnNewDocument", {
    source: earlyPayloadFor(payload, revision),
  });
  return result.identifier ?? null;
}

async function removeEarlyPayload(session, identifier) {
  if (!identifier || session.closed) return;
  await session.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }).catch(() => {});
}


function nextOperationToken() {
  operationSequence += 1;
  return `${process.pid}:${Date.now()}:${operationSequence}`;
}

function operationKindMessage(kind) {
  if (kind === "pause") return "正在暂停皮肤…";
  if (kind === "switch") return "正在切换主题…";
  return "正在应用皮肤…";
}

function operationUiExpression(action, token, state = "loading", message = "") {
  const config = { action, token, state, message };
  return `(() => {
    const config = ${JSON.stringify(config)};
    const hostId = ${JSON.stringify(OPERATION_UI_HOST_ID)};
    const registryKey = ${JSON.stringify(OPERATION_UI_REGISTRY_KEY)};
    const css = ${JSON.stringify(OPERATION_UI_CSS)};
    const revealDelayMs = 16;
    const minimumLoadingMs = 700;
    const stateTtl = (value) => value === "loading" ? 180000
      : value === "success" ? 1800 : value === "cancelled" ? 2400 : 6000;
    const issuedAt = (value) => Number(String(value).split(":")[1]) || 0;
    const positionInMainArea = (host) => {
      const main = document.querySelector(${selectorLiteral("shell-main")}) ||
        document.querySelector("main") ||
        document.querySelector('[role="main"]') || document.documentElement;
      const rect = main.getBoundingClientRect();
      const top = Math.max(0, rect.top);
      const left = Math.max(0, rect.left);
      const width = Math.max(1, Math.min(innerWidth - left, rect.width || innerWidth));
      const height = Math.max(1, Math.min(innerHeight - top, rect.height || innerHeight));
      host.style.setProperty("--dream-skin-operation-top", String(top) + "px");
      host.style.setProperty("--dream-skin-operation-left", String(left) + "px");
      host.style.setProperty("--dream-skin-operation-width", String(width) + "px");
      host.style.setProperty("--dream-skin-operation-height", String(height) + "px");
    };
    const clearTimer = (timer) => { if (timer) clearTimeout(timer); };
    const removeHost = (expectedToken, force = false) => {
      const host = document.getElementById(hostId);
      const registry = window[registryKey];
      if (!force && host?.dataset.operationToken !== expectedToken) return false;
      if (!force && registry?.token && registry.token !== expectedToken) return false;
      clearTimer(registry?.showTimer);
      clearTimer(registry?.expiryTimer);
      clearTimer(registry?.terminalTimer);
      host?.remove();
      if (force || registry?.token === expectedToken) delete window[registryKey];
      return true;
    };
    if (config.action === "clear") {
      removeHost("", true);
      return { visible: false, cleared: true };
    }
    if (config.action === "hide") {
      return { visible: false, removed: removeHost(config.token) };
    }
    let host = document.getElementById(hostId);
    if (config.action === "show") {
      const currentIssuedAt = Number(host?.dataset.operationIssuedAt || 0);
      if (host?.dataset.operationToken !== config.token && currentIssuedAt > issuedAt(config.token)) {
        return { visible: false, stale: true };
      }
      removeHost("", true);
      host = document.createElement("div");
      host.id = hostId;
      host.dataset.operationToken = config.token;
      host.dataset.operationIssuedAt = String(issuedAt(config.token));
      host.dataset.state = config.state;
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      host.setAttribute("aria-atomic", "true");
      const rgb = getComputedStyle(document.body || document.documentElement).backgroundColor.match(/\\d+(?:\\.\\d+)?/g)?.map(Number);
      const light = rgb?.length >= 3
        ? (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) > 150
        : matchMedia("(prefers-color-scheme: light)").matches;
      host.dataset.tone = light ? "light" : "dark";
      positionInMainArea(host);
      const shadow = host.attachShadow({ mode: "open" });
      const styleNode = document.createElement("style");
      styleNode.textContent = css;
      const statusNode = document.createElement("div");
      statusNode.className = "status";
      const indicator = document.createElement("span");
      indicator.className = "indicator";
      indicator.setAttribute("aria-hidden", "true");
      const messageNode = document.createElement("span");
      messageNode.className = "message";
      messageNode.textContent = config.message;
      statusNode.append(indicator, messageNode);
      shadow.append(styleNode, statusNode);
      document.documentElement.append(host);
      const registry = {
        token: config.token,
        startedAt: Date.now(),
        showTimer: null,
        expiryTimer: null,
        terminalTimer: null,
      };
      registry.showTimer = setTimeout(() => {
        const current = document.getElementById(hostId);
        if (current?.dataset.operationToken === config.token) current.dataset.visible = "true";
      }, revealDelayMs);
      registry.expiryTimer = setTimeout(() => removeHost(config.token), stateTtl(config.state));
      window[registryKey] = registry;
      return { visible: true, state: config.state };
    }
    if (!host || host.dataset.operationToken !== config.token) {
      return { visible: false, stale: true };
    }
    const registry = window[registryKey];
    clearTimer(registry?.terminalTimer);
    clearTimer(registry?.expiryTimer);
    positionInMainArea(host);
    const terminal = config.state === "success" || config.state === "error" || config.state === "cancelled";
    const remainingLoadingMs = terminal && host.dataset.state === "loading" && registry?.startedAt
      ? Math.max(0, registry.startedAt + minimumLoadingMs - Date.now())
      : 0;
    if (remainingLoadingMs > 0 && registry?.token === config.token) {
      registry.terminalTimer = setTimeout(() => {
        const current = document.getElementById(hostId);
        const currentRegistry = window[registryKey];
        if (current?.dataset.operationToken !== config.token || currentRegistry?.token !== config.token) return;
        current.dataset.state = config.state;
        current.dataset.visible = "true";
        const currentMessage = current.shadowRoot?.querySelector(".message");
        if (currentMessage) currentMessage.textContent = config.message;
        clearTimer(currentRegistry.expiryTimer);
        currentRegistry.expiryTimer = setTimeout(() => removeHost(config.token), stateTtl(config.state));
      }, remainingLoadingMs);
      return { visible: true, state: "loading", deferred: true };
    }
    host.dataset.state = config.state;
    host.dataset.visible = "true";
    const messageNode = host.shadowRoot?.querySelector(".message");
    if (messageNode) messageNode.textContent = config.message;
    if (registry?.token === config.token) {
      registry.expiryTimer = setTimeout(() => removeHost(config.token), stateTtl(config.state));
    }
    return { visible: true, state: config.state };
  })()`;
}

async function updateOperationUi(session, action, token, state, message, timeoutMs = 10000) {
  if (session.closed) return false;
  const result = await session.evaluate(
    operationUiExpression(action, token, state, message),
    timeoutMs,
  );
  return Boolean(result?.visible || result?.cleared || result?.removed);
}

async function bestEffortOperationUi(session, action, token, state, message, timeoutMs = 10000) {
  try {
    return await updateOperationUi(session, action, token, state, message, timeoutMs);
  } catch (error) {
    console.error(`[dream-skin] client status unavailable: ${error.message}`);
    return false;
  }
}

async function presentOperationUi(session, token, state, message, timeoutMs = 10000) {
  const updated = await bestEffortOperationUi(
    session, "update", token, state, message, timeoutMs,
  );
  if (updated) return true;
  return bestEffortOperationUi(session, "show", token, state, message, timeoutMs);
}

async function removeFromSession(session) {
  try {
    return await session.evaluate(`(() => {
      window.__CODEX_DREAM_SKIN_DISABLED__ = true;
      const state = window.__CODEX_DREAM_SKIN_STATE__;
      let cleaned = false;
      try { cleaned = Boolean(state?.cleanup && state.cleanup()); } catch {}
      if (cleaned) return true;
      const root = document.documentElement;
      for (const attribute of [...(root?.attributes || [])]) {
        if (attribute.name.startsWith('data-dream-')) root.removeAttribute(attribute.name);
      }
      for (const property of [...(root?.style || [])]) {
        if (property.startsWith('--dream-') || property.startsWith('--ds-')) {
          root.style.removeProperty(property);
        }
      }
      for (const node of document.querySelectorAll('[data-ds-part]')) {
        node.removeAttribute('data-ds-part');
      }
      const sheets = window.__CODEX_DREAM_SKIN_STYLE_SHEETS__;
      if (sheets && 'adoptedStyleSheets' in document) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets]
          .filter((sheet) => !sheets.has(sheet));
      }
      delete window.__CODEX_DREAM_SKIN_STYLE_SHEETS__;
      try { if (state?.artUrl) URL.revokeObjectURL(state.artUrl); } catch {}
      document.getElementById('codex-dream-skin-style')?.remove();
      document.getElementById('codex-dream-skin-chrome')?.remove();
      document.getElementById('codex-dream-skin-media')?.remove();
      delete window.__CODEX_DREAM_SKIN_STATE__;
      return true;
    })()`);
  } finally {
    await setStreamCspBypass(session, false).catch(() => {});
  }
}

async function verifyRemovedSession(session) {
  return session.evaluate(`(() => {
    const root = document.documentElement;
    const hasAttributes = [...root.attributes].some((attribute) =>
      attribute.name.startsWith('data-dream-'));
    const hasVariables = [...root.style].some((property) =>
      property.startsWith('--dream-') || property.startsWith('--ds-'));
    const hasParts = Boolean(document.querySelector('[data-ds-part]'));
    const sheets = window.__CODEX_DREAM_SKIN_STYLE_SHEETS__;
    const hasSheets = Boolean(sheets?.size && 'adoptedStyleSheets' in document &&
      [...document.adoptedStyleSheets].some((sheet) => sheets.has(sheet)));
    return !hasAttributes && !hasVariables && !hasParts && !hasSheets &&
      !document.getElementById('codex-dream-skin-style') &&
      !document.getElementById('codex-dream-skin-media') &&
      !window.__CODEX_DREAM_SKIN_STATE__;
  })()`);
}

export async function cleanupExcludedSurface(session) {
  if (!await removeFromSession(session)) return false;
  return verifyRemovedSession(session);
}

export async function verifySession(
  session,
  targetId,
  expectedThemeId = null,
  expectedRevision = null,
  previousSample = undefined,
  verificationOptions = {},
) {
  const softwareVideoDecode = verificationOptions?.softwareVideoDecode === true;
  const suppressDecodeCompatibilityHint =
    verificationOptions?.suppressDecodeCompatibilityHint === true;
  const compatibilityHint = suppressDecodeCompatibilityHint ? null : softwareVideoDecode
    ? "Video decode still failed after launching with -SoftwareVideoDecode. The video codec or file may be unsupported."
    : "Video decode failed. Try a fresh launch with -SoftwareVideoDecode.";
  const nativeWindow = await inspectTargetWindow(session, targetId);
  return session.evaluate(`(() => {
    const box = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const opacity = Number.parseFloat(style.opacity);
      const right = Number.isFinite(r.right) ? r.right : r.x + r.width;
      const bottom = Number.isFinite(r.bottom) ? r.bottom : r.y + r.height;
      let cssVisible = r.width > 0 && r.height > 0 && style.display !== 'none' &&
        style.visibility !== 'hidden' && style.visibility !== 'collapse' &&
        style.contentVisibility !== 'hidden' && (!Number.isFinite(opacity) || opacity > 0);
      try {
        if (typeof node.checkVisibility === 'function') {
          cssVisible = cssVisible && node.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          });
        }
      } catch {}
      const intersectsViewport = right > 0 && bottom > 0 && r.x < innerWidth && r.y < innerHeight;
      return {
        x: Math.round(r.x), y: Math.round(r.y),
        width: Math.round(r.width), height: Math.round(r.height),
        visible: Boolean(node.isConnected !== false && cssVisible && intersectsViewport),
        withinViewport: r.x >= 0 && r.y >= 0 && right <= innerWidth + 1 && bottom <= innerHeight + 1,
      };
    };
    const activeNodes = (selector) => [...document.querySelectorAll(selector)]
      .filter((node) => !node.closest?.('[data-app-shell-active-page="false"]'));
    // Hidden home-icon is an intentional theme rule: use ancestry for signals,
    // and the existing visibility test only for measured layout landmarks.
    const firstActive = (selector) => activeNodes(selector)[0] ?? null;
    const firstVisible = (selector) => {
      const nodes = activeNodes(selector);
      return nodes.find((node) => box(node)?.visible) ?? nodes[0] ?? null;
    };
    const homeIndicator = firstActive(${selectorLiteral("home-icon")});
    const homeSignal = homeIndicator ?? firstActive(${selectorLiteral("game-source")}) ??
      firstActive(${selectorLiteral("home-suggestions")});
    const homeRoute = homeSignal?.closest('[role="main"]') ?? null;
    // Codex 26.721.x can render the home content before home-icon. Reuse the
    // already-resolved semantic home container so a healthy home session is
    // not rejected solely because the stricter home-icon selector is late.
    const home = firstVisible(${selectorLiteral("home-route")}) ?? homeRoute;
    const suggestions = home?.querySelector(${selectorLiteral("home-suggestions")}) ?? null;
    const cardButtons = suggestions ? [...suggestions.querySelectorAll('button')] : [];
    const cards = cardButtons.map(box);
    const visibleCards = cards.filter((item) => item?.visible);
    const suggestionLabels = cardButtons.flatMap((button) => {
      const expectedColor = getComputedStyle(button).color;
      return [...button.querySelectorAll('*')]
        .filter((node) => [...node.childNodes].some((child) =>
          child.nodeType === 3 && child.textContent.trim()))
        .map((node) => ({
          ...box(node),
          text: String(node.textContent ?? "").trim().slice(0, 80),
          color: getComputedStyle(node).color,
          expectedColor,
        }));
    });
    const visibleSuggestionLabels = suggestionLabels.filter((item) => item?.visible);
    const suggestionLabelColorsMatch = visibleSuggestionLabels.every((item) =>
      item.color === item.expectedColor);
    const settingsAnchor = firstVisible(${selectorLiteral("settings-panel")}) ||
      firstVisible(${selectorLiteral("appearance-radio")}) ||
      firstVisible(${stableTestidLiteral("theme-preview")});
    const runtime = window.__CODEX_DREAM_SKIN_STATE__;
    const adopted = runtime?.styleMode === 'adopted' &&
      [...document.adoptedStyleSheets].includes(runtime.styleSheet);
    const fallback = runtime?.styleMode === 'style' &&
      document.getElementById('codex-dream-skin-style') === runtime.styleNode;
    // Codex 26.721+ moved the real home content out of home.firstElementChild's
    // descendant chain: that wrapper now only holds the (usually empty) native
    // .home-banners slot, and the actual content became its sibling instead
    // (see #244). Prefer a sibling of the banner-holding wrapper when present;
    // fall back to the pre-26.721 first-child chain (deepest visible node)
    // otherwise, so older Codex builds keep working unchanged.
    const homeChildren = home?.children ? Array.from(home.children) : [];
    const bannerHolder = homeChildren.find((el) => el.querySelector(${selectorLiteral("home-banners")}));
    const siblingCandidates = homeChildren.filter((el) => el !== bannerHolder).map(box);
    const heroChain = [];
    for (let node = home?.firstElementChild ?? null; node && heroChain.length < 3;
      node = node.firstElementChild) heroChain.push(node);
    const boxableChain = heroChain.filter((node) => typeof node?.getBoundingClientRect === "function");
    const chainCandidates = boxableChain.map(box);
    const hero = siblingCandidates.find((item) => item?.visible && item.width >= 280 && item.height >= 120)
      ?? chainCandidates.findLast((item) => item?.visible)
      ?? siblingCandidates.find((item) => item?.visible)
      ?? box(boxableChain[boxableChain.length - 1]);
    const media = document.getElementById('codex-dream-skin-media');
    const recoveredFrame = runtime?.recoveredFrame?.();
    const result = {
      installed: document.documentElement.getAttribute('data-dream-skin') === 'active',
      version: runtime?.version ?? null,
      expectedVersion: ${JSON.stringify(SKIN_VERSION)},
      themeId: runtime?.themeId ?? null,
      revision: runtime?.revision ?? null,
      styleMode: runtime?.styleMode ?? null,
      stylePresent: Boolean(adopted || fallback),
      scope: runtime?.scope ?? null,
      businessClassPollution: [...document.querySelectorAll('[class]')].filter((node) =>
        [...node.classList].some((name) => /^(?:dream-|codex-dream-skin(?:-|$))/.test(name))
      ).length,
      mediaType: window.__CODEX_DREAM_SKIN_STATE__?.config?.mediaType ?? 'image',
      transport: window.__CODEX_DREAM_SKIN_STATE__?.config?.transport ?? 'video',
      posterReady: Boolean(window.__CODEX_DREAM_SKIN_STATE__?.posterArtUrl),
      mediaStream: Boolean(window.__CODEX_DREAM_SKIN_STATE__?.config?.streamUrl),
      streamStats: window.__CODEX_DREAM_SKIN_STATE__?.streamStats ?? null,
      wallpaperReveal: window.__CODEX_DREAM_SKIN_STATE__?.config?.wallpaperReveal ?? null,
      mediaPresent: Boolean(media),
      performanceMode: runtime?.config?.performanceMode ?? "smooth",
      mediaErrorCode: media?.error?.code ?? null,
      decodeCompatibilityHint: null,
      decodePlaybackFailed: false,
      mediaReady: recoveredFrame != null ? recoveredFrame > 0 : Boolean(runtime?.mediaUrl && media && !media.error && !media.ended &&
        !media.paused && media.readyState >= 2 && Number.isFinite(media.currentTime)),
      mediaTime: recoveredFrame ?? media?.currentTime ?? null,
      mediaElementOpacity: media ? getComputedStyle(media)?.opacity ?? null : null,
      homePresent: Boolean(home),
      suggestionsPresent: Boolean(suggestions),
      homeSurface: box(home),
      settingsAnchor: box(settingsAnchor),
      hero,
      cards,
      visibleCardCount: visibleCards.length,
      suggestionLabels,
      suggestionLabelColorsMatch,
      composer: box(firstVisible(${selectorLiteral("composer-chrome")})),
      shell: box(firstVisible(${selectorLiteral("shell-main")})),
      sidebar: box(firstVisible(${selectorLiteral("left-panel")})),
      genericMain: box(firstVisible('[data-ds-part="main"], [data-ds-part="home"]')),
      genericInput: box(firstVisible('[data-ds-part="composer"]')),
      nativeWindow: ${JSON.stringify(nativeWindow)},
      documentVisibility: document.visibilityState ?? null,
      documentHidden: document.hidden === true,
      viewport: { width: innerWidth, height: innerHeight },
      documentOverflow: {
        x: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        y: document.documentElement.scrollHeight > document.documentElement.clientHeight,
      },
    };
    const homeScope = result.scope?.baseState === 'home' || result.homePresent;
    const l1ScopePass = result.scope?.level === 'L1' &&
      Array.isArray(result.scope?.missingL1) && result.scope.missingL1.length === 0;
    const genericStructurePass = l1ScopePass && Boolean(result.genericMain?.visible) &&
      Boolean(result.genericInput?.visible || (homeScope && result.homeSurface?.visible));
    const l0SettingsPass = result.scope?.level === 'L0' &&
      result.scope?.baseState === 'settings' && Boolean(result.settingsAnchor?.visible);
    // Codex 26.11xx degrades Home and thread scopes to L0 because that build
    // omits the header tint marker, even though the shell, sidebar and the page
    // surface are plainly visible. Accept those L0 pages so a rendered
    // conversation is not reported as a structural failure that aborts the
    // whole start. Missing shell or sidebar anchors still fail closed.
    const l0SurfacePass = result.scope?.level === 'L0' &&
      Boolean(result.shell?.visible && result.sidebar?.visible) &&
      (Boolean(result.settingsAnchor?.visible) ||
       Boolean(result.homeSurface?.visible) ||
       Boolean((result.composer ?? result.genericInput)?.visible));
    const structurePass = l0SettingsPass || l0SurfacePass || (l1ScopePass &&
      (Boolean(result.shell?.visible && result.sidebar?.visible) || genericStructurePass));
    const documentPass = result.documentVisibility === 'visible' && !result.documentHidden;
    const viewportPass = result.viewport.width >= ${MIN_RENDERER_VIEWPORT_WIDTH} &&
      result.viewport.height >= ${MIN_RENDERER_VIEWPORT_HEIGHT};
    const nativeWindowPass = result.nativeWindow?.pass === true;
    // Codex 26.721.x (Chrome/150) cannot resolve a native window for our target
    // even when that window is real, focused and on-screen (-32000), and older
    // builds omit the Browser domain outright (-32601). The injector classifies
    // both as unsupported; in that case fall back to the renderer's own
    // visibility evidence instead of failing every install. documentPass and
    // viewportPass below stay hard requirements, so a genuinely hidden or
    // collapsed window still fails closed. Mirrors the macOS
    // assessRendererVerification fallbackWindowPass. See #256.
    const fallbackWindowPass = result.nativeWindow?.unsupported === true;
    const windowPass = nativeWindowPass || fallbackWindowPass;
    const expectedThemeId = ${JSON.stringify(expectedThemeId)};
    const expectedRevision = ${JSON.stringify(expectedRevision)};
    const payloadPass = (!expectedThemeId || result.themeId === expectedThemeId) &&
      (!expectedRevision || result.revision === expectedRevision);
    result.expectedThemeId = expectedThemeId;
    result.expectedRevision = expectedRevision;
    result.readiness = {
      windowPass, documentPass, viewportPass, structurePass,
      nativeWindowPass, fallbackWindowPass,
    };
    // A visible shell can coexist with a Home composer pushed below the window.
    // Mere intersection is insufficient: the observed Windows regression left
    // only 37px of a 98px composer inside a 600px viewport. Keep this requirement
    // scoped to Home, since tool/settings pages can legitimately omit input.
    const homeComposer = result.composer ?? result.genericInput;
    result.homeComposerPass = !homeScope || Boolean(
      homeComposer?.visible && homeComposer.withinViewport
    );
    const homePass = !homeScope || (
      result.homeComposerPass &&
      result.homePresent && Boolean(result.homeSurface?.visible) &&
      ((result.hero?.visible && result.hero.width >= 280 && result.hero.height >= 120) ||
        Boolean(result.genericMain?.visible)) &&
      (!result.suggestionsPresent || result.visibleCardCount === 0 || (
        result.suggestionLabels.filter((item) => item?.visible).length >= result.visibleCardCount &&
        result.suggestionLabelColorsMatch
      ))
    );
    // A hidden document whose shell is installed, structured and in-viewport
    // is a deferred-render session, not a failed one: the renderer's revival
    // machinery (stream revive / element rebuild on visibilitychange) starts
    // the wallpaper the moment the user actually looks at the window. Requiring
    // live visibility and streaming evidence here fails every start launched
    // while the user is in another maximized window.
    const visibilityDeferred = !documentPass && windowPass && viewportPass && structurePass &&
      result.installed && result.stylePresent;
    result.readiness.visibilityDeferred = visibilityDeferred;
    // Compare against the effective CSS value (the renderer rounds to two decimals).
    // With a zero reveal the renderer intentionally pauses files and tears down streams.
    const reveal = result.wallpaperReveal;
    const opacityMatches = Number.isFinite(reveal) && reveal >= 0 && reveal <= 1 &&
      result.mediaPresent && Math.abs(parseFloat(result.mediaElementOpacity) - Number(reveal.toFixed(2))) < 0.001;
    const previousTime = ${JSON.stringify(previousSample?.mediaReady ? previousSample.mediaTime : null)};
    // Startup polls supply null on the first probe. Require two decoded samples
    // with different timestamps, including when a short looping file wraps.
    const advancing = ${previousSample === undefined} ||
      (Number.isFinite(previousTime) && previousTime !== result.mediaTime);
    const videoPass = opacityMatches && (reveal === 0
      ? (media.paused || runtime?.playbackStatus?.()?.state === "paused") && (!result.mediaStream || !runtime.mediaUrl)
      : result.mediaReady && advancing &&
        (!result.mediaStream || result.streamStats?.status === 'direct' ||
          (result.streamStats?.chunks > 0 && result.streamStats?.bytes > 0)));
    const renderedShellPass = result.installed && result.version === result.expectedVersion &&
      result.stylePresent && result.businessClassPollution === 0 && !result.documentOverflow.x &&
      windowPass && (documentPass || visibilityDeferred) && viewportPass && structurePass &&
      payloadPass && homePass;
    const activeVideoPlayback = result.mediaType === 'video' && result.transport !== 'poster' &&
      documentPass && !visibilityDeferred && result.mediaPresent &&
      Number.isFinite(reveal) && reveal > 0 && opacityMatches &&
      media?.error?.code === 3 && !(recoveredFrame > 0);
    result.decodePlaybackFailed = Boolean(renderedShellPass && activeVideoPlayback && !videoPass);
    result.decodeCompatibilityHint = result.decodePlaybackFailed
      ? ${JSON.stringify(compatibilityHint)} : null;
    result.pass = renderedShellPass &&
      (visibilityDeferred || result.mediaType !== 'video' ||
        (result.transport === 'poster' ? result.posterReady : videoPass));
    return result;
  })()`);
}

async function waitForVerifiedSession(
  session,
  targetId,
  timeoutMs,
  expectedThemeId = null,
  expectedRevision = null,
  verificationOptions = {},
) {
  const deadline = Date.now() + timeoutMs;
  let lastResult;
  let lastError;
  while (Date.now() < deadline) {
    try {
      lastResult = await verifySession(
        session, targetId, expectedThemeId, expectedRevision, lastResult ?? null,
        verificationOptions,
      );
      lastError = null;
      if (lastResult.pass) return lastResult;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!lastResult && lastError) throw lastError;
  return lastResult;
}

async function capture(session, outputPath) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  await fs.writeFile(outputPath, Buffer.from(result.data, "base64"));
}

async function runBeginOperation(options) {
  const connected = await connectCodexTargets(options.port, options.timeoutMs, options.browserId);
  const operationToken = options.operationToken ?? nextOperationToken();
  let shown = false;
  try {
    const results = await Promise.all(connected.map(({ session }) => presentOperationUi(
      session,
      operationToken,
      "loading",
      operationKindMessage(options.operationKind),
      Math.max(250, Math.floor(options.timeoutMs / 2)),
    )));
    shown = results.some(Boolean);
  } finally {
    for (const { session } of connected) session.close();
  }
  if (!shown) throw new Error("Could not show operation progress in the verified Codex renderer");
  process.stdout.write(`${operationToken}\n`);
}

async function runFinishOperation(options) {
  const connected = await connectCodexTargets(options.port, options.timeoutMs, options.browserId);
  let shown = false;
  try {
    const results = await Promise.all(connected.map(({ session }) => presentOperationUi(
      session,
      options.operationToken,
      options.operationUiState,
      options.operationMessage,
      Math.max(250, Math.floor(options.timeoutMs / 2)),
    )));
    shown = results.some(Boolean);
  } finally {
    for (const { session } of connected) session.close();
  }
  if (!shown) throw new Error("Could not show the completed operation state in the verified Codex renderer");
}

async function runOneShot(options) {
  const connected = await connectCodexTargets(options.port, options.timeoutMs, options.browserId);
  const operationToken = options.mode === "once" || options.mode === "remove"
    ? options.operationToken ?? nextOperationToken()
    : null;
  if (operationToken) {
    const message = options.mode === "remove" ? "正在暂停皮肤…" : "正在准备皮肤…";
    const action = options.operationToken ? presentOperationUi : (session, token, state, text) =>
      bestEffortOperationUi(session, "show", token, state, text);
    await Promise.all(connected.map(({ session }) => action(
      session, operationToken, "loading", message,
    )));
  }
  let loadedPayload = null;
  const verificationOptions = {
    softwareVideoDecode: options.softwareVideoDecode === true,
    suppressDecodeCompatibilityHint: options.suppressDecodeCompatibilityHint === true,
  };
  try {
    loadedPayload = (options.mode === "once" || options.mode === "verify" || options.reload)
      ? await loadPayload(options.themeDir) : null;
  } catch (error) {
    if (operationToken) {
      await Promise.all(connected.map(({ session }) => presentOperationUi(
        session, operationToken, "error", "皮肤准备失败",
      )));
    }
    for (const { session } of connected) session.close();
    throw error;
  }
  const results = [];
  let screenshotCaptured = false;
  try {
    for (const { target, session, probe } of connected) {
      try {
        if (options.mode === "remove") await removeFromSession(session);
        else if (options.mode === "once") {
          if (operationToken) {
            await bestEffortOperationUi(
              session, "update", operationToken, "loading",
              `正在应用「${loadedPayload.theme.name}」…`,
            );
          }
          await applyToSession(session, loadedPayload);
          await new Promise((resolve) => setTimeout(resolve, 850));
        }
        if (options.reload) {
          await session.send("Page.reload", { ignoreCache: true });
          await new Promise((resolve) => setTimeout(resolve, 1600));
          if (options.mode !== "remove") {
            if (operationToken) {
              await presentOperationUi(
                session, operationToken, "loading",
                `正在应用「${loadedPayload.theme.name}」…`,
              );
            }
            await applyToSession(session, loadedPayload);
          }
        }
        if (operationToken) {
          await presentOperationUi(
            session,
            operationToken,
            "loading",
            options.mode === "remove" ? "正在确认皮肤已暂停…" : "正在检查显示效果…",
          );
        }
        const verified = options.mode === "remove"
          ? await verifyRemovedSession(session)
          : (options.reload || options.mode === "once" || options.mode === "verify")
            ? await waitForVerifiedSession(
              session,
              target.id,
              options.timeoutMs,
              loadedPayload?.theme.id ?? null,
              loadedPayload?.revision ?? null,
              verificationOptions,
            )
            : await verifySession(session, target.id, null, null, undefined, verificationOptions);
        results.push({ targetId: target.id, markers: probe.markers, result: verified });
        if (operationToken) {
          const passed = options.mode === "remove" ? verified === true : verified?.pass;
          await presentOperationUi(
            session,
            operationToken,
            passed ? "success" : "error",
            passed
              ? options.mode === "remove" ? "皮肤已暂停" : `已应用「${loadedPayload.theme.name}」`
              : options.mode === "remove" ? "暂停校验失败" : "显示校验失败",
          );
        }
        if (options.screenshot && !screenshotCaptured) {
          if (operationToken) {
            await bestEffortOperationUi(session, "hide", operationToken, "loading", "");
          }
          await capture(session, options.screenshot);
          screenshotCaptured = true;
        }
      } catch (error) {
        if (operationToken) {
          await presentOperationUi(
            session,
            operationToken,
            "error",
            options.mode === "remove" ? "暂停失败，请重试" : "应用失败，请重试",
          );
        }
        results.push({ targetId: target.id, markers: probe?.markers, error: error.message });
      } finally {
        session.close();
      }
    }
  } finally {
    for (const { session } of connected) session.close();
  }
  console.log(JSON.stringify({ mode: options.mode, port: options.port, targets: results }, null, 2));
  const failed = results.length === 0 || results.some((item) =>
    item.error || (options.mode === "remove" ? item.result !== true : !item.result?.pass));
  if (failed) process.exitCode = 2;
}

const decoderSamples = new WeakMap();
export function observeDecoder(session) {
  if (decoderSamples.has(session) || !session.on) return;
  const records = new Map();
  decoderSamples.set(session,records);
  session.on("Media.playerPropertiesChanged", ({playerId,properties}) => {
    if (!Array.isArray(properties) || typeof playerId !== "string") return;
    const info = records.get(playerId) || {};
    for (const {name,value} of properties) {
      if (name === "kTotalBytes") info.bytes = Number(value);
      if (name === "kResolution") info.size = value;
      if (name === "kVideoDecoderName") info.decoder = value;
    }
    records.set(playerId,info);
    if (records.size > 8) records.delete(records.keys().next().value);
  });
  session.on("Media.playersDestroyed", ({playerIds}) => {
    if (Array.isArray(playerIds)) for (const id of playerIds) records.delete(id);
  });
  void session.send("Media.enable").catch(() => {});
}

function decoderLabel(session,sample) {
  if (sample.decoder === "webcodecs") return "webcodecs";
  const matches = [...(decoderSamples.get(session)?.values() || [])].filter(info =>
    sample.bytes > 0 && info.bytes === sample.bytes && info.size === sample.width+"x"+sample.height);
  if (matches.length !== 1) return "native";
  const name = matches[0].decoder;
  if (["D3D11VideoDecoder","D3D12VideoDecoder","VaapiVideoDecoder","VdaVideoDecoder"].includes(name)) return "hardware";
  if (["FFmpegVideoDecoder","VpxVideoDecoder","Dav1dVideoDecoder"].includes(name)) return "software";
  return "native";
}


// Project only known primitives from the renderer. A page cannot choose the
// output location or inject text into the manager. Prefer a playing window.
export async function publishPlayback(sessions, root = path.dirname(themePreferencesPath("win32")), previous) {
  let best = null;
  for (const session of sessions.values()) {
    const sample = await session.evaluate("window.__CODEX_DREAM_SKIN_STATE__?.playbackStatus?.()").catch(() => null);
    if (!sample || !["playing","paused","recovering","poster","failed","loading"].includes(sample.state) ||
        !Number.isSafeInteger(sample.updatedAt) || Math.abs(Date.now() - sample.updatedAt) > 9000 ||
        !Number.isInteger(sample.fps) || sample.fps < 0 || sample.fps > 240 ||
        ![sample.width,sample.height].every(n => Number.isInteger(n) && n >= 0 && n <= 16384)) continue;
    const {state, fps, width, height, updatedAt} = sample;
    best = {state, fps, width, height, updatedAt,
      decoder:decoderLabel(session,sample), degraded:sample.degraded === true};
    if (state === "playing") break;
  }
  if (!best || !(await fs.lstat(root)).isDirectory()) return;
  // Still poll the renderer on every tick for recovery. Coalesce identical
  // samples for one tick, well within the manager's 10 s freshness window.
  const age = Date.now() - previous?.updatedAt;
  if (age >= 0 && age < 5000 && best.updatedAt >= previous.updatedAt &&
      Object.keys(best).every(k => k === "updatedAt" || best[k] === previous[k]) &&
      (await fs.lstat(path.join(root,"playback-status.json")).catch(() => null))?.isFile()) {
    return previous;
  }
  const temp = await fs.mkdtemp(path.join(root, ".playback-"));
  const file = path.join(temp,"status");
  try {
    await fs.writeFile(file,JSON.stringify(best),{flag:"wx",mode:0o600});
    await fs.rename(file,path.join(root,"playback-status.json"));
    return best;
  } finally {
    await fs.unlink(file).catch(() => {});
    await fs.rmdir(temp).catch(() => {});
  }
}


async function runWatch(options) {
  let lastSample = 0;
  let publishing = false;
  let published;
  const identityAnchor = await connectBrowserIdentityAnchor(options.port, options.browserId);
  const sessions = new Map();
  const earlyScripts = new Map();
  const fallbackTargets = new Map();
  const fallbackListeners = new Set();
  const targetFailures = new Map();
  let stopping = false;
  let listFailures = 0;
  let lastListErrorLogAt = 0;
  let lastThemeErrorLogAt = 0;
  let lastStrongThemeAuditAt = 0;
  let loadedPayload = null;
  let paused = false;
  const powerPolicy = resolvePowerPolicy(process.env);
  const monitorNeeded = () => !paused && (loadedPayload?.mediaType === "video" || loadedPayload?.mediaStreamUrl) &&
    (powerPolicy.pauseWhenCovered || powerPolicy.saveOnBattery || process.env.CODEX_DREAM_SKIN_IDLE_SAVER === "1");
  let batteryApplied = false;
  let latestPowerDetail = resolvePowerEventDetail(null, powerPolicy);
  let powerBroadcastInFlight = false;
  let lastPowerErrorLogAt = 0;
  let lastBroadcast = 0;
  const powerMonitor = createPowerMonitor({
    onState: (sample, meta) => {
      const next = resolvePowerEventDetail(sample, powerPolicy);
      if (process.env.CODEX_DREAM_SKIN_IDLE_SAVER === "1" && meta.raw?.idle) next.battery = true;
      if (next.covered === latestPowerDetail.covered && next.battery === latestPowerDetail.battery &&
          Date.now()-lastBroadcast < 10000 && lastPowerErrorLogAt < lastBroadcast) return;
      latestPowerDetail = next;
      broadcastPowerState();
    },
  });
  function broadcastPowerState() {
    if (powerBroadcastInFlight || sessions.size === 0) return;
    powerBroadcastInFlight = true;
    lastBroadcast = Date.now();
    void notifyPowerSessions(sessions, latestPowerDetail, () => {
      if (Date.now() - lastPowerErrorLogAt < 30000) return;
      lastPowerErrorLogAt = Date.now();
      console.error("[dream-skin] power event delivery unavailable; retrying on the next sample");
    }).finally(() => { powerBroadcastInFlight = false; });
  }
  const stop = () => { stopping = true; };
  const rejectTarget = (target, baseDelayMs, error = null) => {
    const previous = targetFailures.get(target.id) ?? { failures: 0, lastLogAt: 0 };
    const failures = previous.failures + 1;
    const delayMs = Math.min(30000, baseDelayMs * (2 ** Math.min(failures - 1, 4)));
    const now = Date.now();
    if (error && (failures === 1 || now - previous.lastLogAt >= 30000)) {
      console.error(`[dream-skin] inject failed for ${target.id}: ${error.message}; retrying in ${delayMs}ms`);
      previous.lastLogAt = now;
    }
    targetFailures.set(target.id, { failures, lastLogAt: previous.lastLogAt, until: now + delayMs });
  };
  const attachLoadFallback = (id, target, session) => {
    if (fallbackListeners.has(id)) return;
    fallbackListeners.add(id);
    // Marks that this session re-injects the theme after a navigation, which
    // makes the one-shot stream CSP reload in applyToSession safe.
    session.dreamSkinStreamReinjectOnLoad = true;
    let lastReinjectErrorLogAt = 0;
    session.on("Page.loadEventFired", () => {
      if (!fallbackTargets.get(id) && loadedPayload?.mediaType !== "video" && !loadedPayload?.mediaStreamUrl) return;
      setTimeout(() => {
        const operation = paused ? removeFromSession(session) : applyToSession(session, loadedPayload);
        operation.catch((error) => {
          if (Date.now() - lastReinjectErrorLogAt >= 30000) {
            console.error(`[dream-skin] reinject failed for ${target.id}: ${error.message}`);
            lastReinjectErrorLogAt = Date.now();
          }
        });
      }, 250);
    });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    loadedPayload = await loadPayload(options.themeDir);
    lastStrongThemeAuditAt = Date.now();
    if (monitorNeeded()) powerMonitor.start();
    // Compat overrides may land after the first payload build. Restage the
    // payload so future sessions (new renderers, reloads) use the merged
    // contract; sessions already injected keep what they have by design.
    void compatProfileReady.then(async (applied) => {
      if (!applied || stopping) return;
      try {
        loadedPayload = await loadPayload(options.themeDir);
      } catch {
        // Keep serving the previous payload; the audit loop owns surfacing
        // theme errors.
      }
    });
    paused = await fileExists(options.pauseFile);
    while (!stopping) {
      if (identityAnchor.closed) {
        console.error("[dream-skin] original CDP browser identity closed; watcher is stopping instead of reconnecting");
        process.exitCode = 3;
        break;
      }
      let targets = [];
      try {
        targets = await listAppTargets(options.port);
        listFailures = 0;
      } catch (error) {
        listFailures += 1;
        const retryMs = Math.min(10000, 1000 * (2 ** Math.min(listFailures - 1, 4)));
        if (listFailures === 1 || Date.now() - lastListErrorLogAt >= 30000) {
          console.error(`[dream-skin] ${new Date().toISOString()} ${error.message}; retrying in ${retryMs}ms`);
          lastListErrorLogAt = Date.now();
        }
        await new Promise((resolve) => setTimeout(resolve, retryMs));
        continue;
      }

      const nextPaused = await fileExists(options.pauseFile);
      if (!nextPaused && !publishing && (loadedPayload?.mediaType === "video" || loadedPayload?.mediaStreamUrl) &&
          sessions.size && Date.now() - lastSample >= 3400) {
        lastSample = Date.now();
        publishing = true;
        void publishPlayback(sessions, undefined, published)
          .then(sample => { published = sample; })
          .catch(() => { published = undefined; })
          .finally(() => { publishing = false; });
      }
      let nextPayload = loadedPayload;
      if (!nextPaused) {
        try {
          const now = Date.now();
          let shouldAudit = batteryApplied !== latestPowerDetail.battery || !loadedPayload || now - lastStrongThemeAuditAt >= STRONG_THEME_AUDIT_MS;
          if (!shouldAudit) {
            const preferences = { preferencesPath: themePreferencesPath("win32") };
            const [userTransparency, mode] = await Promise.all([
              readThemeTransparency(loadedPayload.theme.id, preferences), readPerformanceMode(preferences),
            ]);
            shouldAudit = userTransparency !== loadedPayload.theme.userTransparency ||
              mode !== loadedPayload.theme.performanceMode;
          }
          if (!shouldAudit) {
            try {
              shouldAudit = await readThemeSourceStamp(loadedPayload) !== loadedPayload.sourceStamp;
            } catch {
              shouldAudit = true;
            }
          }
          if (shouldAudit) {
            const onBattery = latestPowerDetail.battery;
            const candidateTheme = await loadTheme(options.themeDir,{onBattery});
            batteryApplied = onBattery;
            lastStrongThemeAuditAt = now;
            if (!loadedPayload || candidateTheme.fingerprint !== loadedPayload.fingerprint) {
              nextPayload = await loadPayload(options.themeDir, candidateTheme);
            } else {
              loadedPayload.sourceStamp = candidateTheme.sourceStamp;
            }
          }
        } catch (error) {
          if (Date.now() - lastThemeErrorLogAt >= 30000) {
            console.error(`[dream-skin] theme update rejected: ${error.message}; keeping the active theme`);
            lastThemeErrorLogAt = Date.now();
          }
        }
      }
      const pauseChanged = nextPaused !== paused;
      const payloadChanged = !nextPaused && nextPayload !== loadedPayload;
      const previousRevision = loadedPayload?.revision;
      const opacityOnlyChanged = payloadChanged && !pauseChanged &&
        isOpacityOnlyThemeChange(loadedPayload, nextPayload);
      loadedPayload = nextPayload;
      paused = nextPaused;

      if (pauseChanged || payloadChanged) {
        if (!monitorNeeded()) powerMonitor.stop();
        else powerMonitor.start();
        for (const [id, session] of sessions) {
          try {
            const previousEarlyScript = earlyScripts.get(id);
            if (paused) {
              await removeFromSession(session);
              await removeEarlyPayload(session, previousEarlyScript);
              earlyScripts.delete(id);
              fallbackTargets.delete(id);
            } else {
              let nextEarlyScript = null;
              try {
                nextEarlyScript = await registerEarlyPayload(
                  session,
                  loadedPayload.payload,
                  loadedPayload.fingerprint,
                );
                if (!nextEarlyScript) throw new Error("CDP did not return an early-script identifier");
                fallbackTargets.set(id, false);
              } catch (error) {
                fallbackTargets.set(id, true);
                console.error(`[dream-skin] early theme refresh unavailable for ${id}: ${error.message}`);
                attachLoadFallback(id, { id }, session);
              }
              if (nextEarlyScript) earlyScripts.set(id, nextEarlyScript);
              else earlyScripts.delete(id);
              await removeEarlyPayload(session, previousEarlyScript);
              // Stream themes share the video need for the load fallback:
              // their one-shot CSP-bypass reload depends on its marker.
              if (loadedPayload.mediaType === "video" || loadedPayload.mediaStreamUrl) {
                attachLoadFallback(id, { id }, session);
              }
              await applyToSession(session, loadedPayload, opacityOnlyChanged ? previousRevision : null);
            }
          } catch (error) {
            console.error(`[dream-skin] live theme update failed for ${id}: ${error.message}`);
            await removeEarlyPayload(session, earlyScripts.get(id));
            earlyScripts.delete(id);
            fallbackTargets.delete(id);
            fallbackListeners.delete(id);
            session.close();
            sessions.delete(id);
          }
        }
        console.log(paused ? "[dream-skin] paused" : `[dream-skin] active theme ${loadedPayload.theme.id}`);
      }

      const activeIds = new Set(targets.map((target) => target.id));
      for (const id of targetFailures.keys()) {
        if (!activeIds.has(id)) targetFailures.delete(id);
      }
      for (const [id, session] of sessions) {
        if (!activeIds.has(id) || session.closed) {
          await removeEarlyPayload(session, earlyScripts.get(id));
          earlyScripts.delete(id);
          fallbackTargets.delete(id);
          fallbackListeners.delete(id);
          session.close();
          sessions.delete(id);
          targetFailures.delete(id);
        }
      }

      for (const target of targets) {
        if (identityAnchor.closed) break;
        if (sessions.has(target.id)) continue;
        if ((targetFailures.get(target.id)?.until ?? 0) > Date.now()) continue;
        let session;
        let earlyScriptId = null;
        try {
          session = await connectTarget(target, options.port);
          if (identityAnchor.closed) throw new CdpIdentityMismatchError("Original CDP browser identity closed");
          let earlyInjectionFallback = false;
          if (!paused) {
            try {
              earlyScriptId = await registerEarlyPayload(
                session,
                loadedPayload.payload,
                loadedPayload.fingerprint,
              );
              if (!earlyScriptId) throw new Error("CDP did not return an early-script identifier");
              await session.evaluate(earlyPayloadFor(loadedPayload.payload, loadedPayload.fingerprint));
            } catch (error) {
              await removeEarlyPayload(session, earlyScriptId);
              earlyScriptId = null;
              earlyInjectionFallback = true;
              console.error(`[dream-skin] early injection unavailable for ${target.id}: ${error.message}`);
            }
          }
          const probe = await waitForCodexProbe(session);
          if (!probe?.codex) {
            await removeEarlyPayload(session, earlyScriptId);
            if (probe?.excludedPetSurface && !await cleanupExcludedSurface(session)) {
              throw new Error("Excluded Pet surface cleanup did not verify");
            }
            rejectTarget(target, 5000);
            session.close();
            continue;
          }
          fallbackTargets.set(target.id, earlyInjectionFallback);
          const streamEnabledAtAttach = Boolean(loadedPayload.mediaStreamUrl);
          // Stream themes need the CSP bypass active before their document
          // loads; when the attach lands on an already-loaded page the bypass
          // only reaches the NEXT document, so the load fallback (which owns
          // the one-shot reload marker) must be attached for them too.
          if (earlyInjectionFallback || loadedPayload.mediaType === "video" || streamEnabledAtAttach) {
            attachLoadFallback(target.id, target, session);
          }
          // Codex 26.1103 enforces page CSP against the loopback stream:
          // enable the bypass as early as possible so a still-loading
          // document inherits it.
          if (!paused && streamEnabledAtAttach) {
            await setStreamCspBypass(session, true).catch(() => {});
          }
          if (identityAnchor.closed) throw new CdpIdentityMismatchError("Original CDP browser identity closed");
          let earlyApplied = false;
          if (!paused && !earlyInjectionFallback) {
            earlyApplied = await session.evaluate(
              `window.__CODEX_DREAM_SKIN_EARLY_APPLIED__ === ${JSON.stringify(loadedPayload.fingerprint)}`,
            ).catch(() => false);
          }
          if (paused) await removeFromSession(session);
          // Stream themes always go through applyToSession even when the
          // early script already applied: it owns the CSP-bypass enable and
          // the one-shot reload decision for pages loaded before the bypass.
          else if (!earlyApplied || loadedPayload.mediaType === "video" || streamEnabledAtAttach) {
            await applyToSession(session, loadedPayload);
          }
          sessions.set(target.id, session);
          broadcastPowerState();
          if (earlyScriptId) earlyScripts.set(target.id, earlyScriptId);
          targetFailures.delete(target.id);
          console.log(`[dream-skin] injected target ${target.id}`);
        } catch (error) {
          await removeEarlyPayload(session, earlyScriptId);
          fallbackTargets.delete(target.id);
          fallbackListeners.delete(target.id);
          session?.close();
          if (identityAnchor.closed || error instanceof CdpIdentityMismatchError) break;
          rejectTarget(target, 2500, error);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  } finally {
    powerMonitor.stop();
    identityAnchor.close();
    for (const [id, session] of sessions) {
      await removeEarlyPayload(session, earlyScripts.get(id));
      session.close();
    }
    earlyScripts.clear();
    fallbackTargets.clear();
    fallbackListeners.clear();
  }
}

if (path.resolve(process.argv[1] || "") === path.resolve(scriptPath)) {
  const options = parseArgs(process.argv.slice(2));
  if (COMPAT_PROFILE_FETCH_MODES.has(options.mode)) startCompatProfileFetch();
  if (options.mode === "self-test") {
  const valid = validatedDebuggerUrl({ webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/page/test` }, options.port);
  const browserId = browserIdFromVersion({
    webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/browser/test-browser`,
  }, options.port);
  const invalid = [
    "ws://example.com/devtools/page/test",
    `ws://127.0.0.1:${options.port + 1}/devtools/page/test`,
    `wss://127.0.0.1:${options.port}/devtools/page/test`,
    `ws://user@127.0.0.1:${options.port}/devtools/page/test`,
    `ws://127.0.0.1:${options.port}/unexpected/test`,
    `ws://127.0.0.1:${options.port}/devtools/page/test?query=1`,
  ];
  for (const value of invalid) {
    let rejected = false;
    try { validatedDebuggerUrl({ webSocketDebuggerUrl: value }, options.port); } catch { rejected = true; }
    if (!rejected) throw new Error(`CDP URL validation accepted an unsafe URL: ${value}`);
  }
  const invalidBrowserUrls = [
    `ws://127.0.0.1:${options.port}/devtools/page/not-a-browser`,
    `ws://127.0.0.1:${options.port}/devtools/browser/bad%20id`,
    `ws://127.0.0.1:${options.port}/devtools/browser/test?query=1`,
  ];
  for (const value of invalidBrowserUrls) {
    let rejected = false;
    try { browserIdFromVersion({ webSocketDebuggerUrl: value }, options.port); } catch { rejected = true; }
    if (!rejected) throw new Error(`Browser identity validation accepted an unsafe URL: ${value}`);
  }
  const validPageTarget = {
    id: "page-test",
    type: "page",
    url: "app://codex/",
    webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/page/page-test`,
  };
  const invalidPageTargets = [
    { ...validPageTarget, webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/browser/page-test` },
    { ...validPageTarget, id: "other-page" },
    { ...validPageTarget, id: 123 },
    { ...validPageTarget, type: "other" },
  ];
  if (!valid || browserId !== "test-browser" || !isValidCdpPageTarget(validPageTarget, options.port) ||
      invalidPageTargets.some((item) => isValidCdpPageTarget(item, options.port))) {
    throw new Error("CDP URL and target validation self-test failed");
  }
  const validMessage = parseCdpMessage('{"id":7,"result":{"ok":true}}');
  const invalidMessages = ["{not-json", "null", '"text"', "42", "true"];
  if (validMessage?.id !== 7 || validMessage.result?.ok !== true ||
      invalidMessages.some((value) => parseCdpMessage(value) !== null)) {
    throw new Error("CDP message validation self-test failed");
  }
  if (/dispatchKeyEvent|dispatchMouseEvent/.test(capture.toString())) {
    throw new Error("Screenshot capture must not dispatch renderer input events");
  }
  const probeLine = parsePowerMonitorLine(JSON.stringify({
    schemaVersion: 1, covered: true, battery: true, reason: "minimized",
  }));
  const probeFilter = createPowerStateFilter({ trueSamples: 2 });
  if (!probeLine || probeFilter(probeLine).covered || !probeFilter(probeLine).covered ||
      resolvePowerEventDetail(probeLine, { saveOnBattery: false }).battery ||
      !resolvePowerEventDetail(probeLine, { saveOnBattery: true }).battery ||
      !powerEventExpression({ covered: true, battery: false })
        .includes('new CustomEvent("dream-skin-power"')) {
    throw new Error("Power-awareness pure validation self-test failed");
  }
  if (powerMonitorArguments(POWER_MONITOR_INTERVAL_MS).at(-1).length > 30000) {
    throw new Error("Power monitor encoded command exceeds the Windows command-line budget");
  }
  const powerSelfTest = await runPowerMonitorSelfTest();
  if (!powerSelfTest.pass) {
    throw new Error(`Power monitor Windows self-test failed: ${powerSelfTest.error}`);
  }
  console.log(JSON.stringify({
    pass: true,
    version: SKIN_VERSION,
    test: "loopback-cdp-validation",
    powerMonitor: powerSelfTest.skipped ? "skipped-non-windows" : "passed",
  }));
  } else if (options.mode === "check-payload") {
    const loaded = await loadPayload(options.themeDir);
    const unresolved = /__DREAM_SKIN_[A-Z0-9_]+_JSON__/.test(loaded.payload);
    if (unresolved) {
      throw new Error("Payload placeholders were not fully replaced");
    }
    console.log(JSON.stringify({
      pass: true,
      version: SKIN_VERSION,
      payloadBytes: Buffer.byteLength(loaded.payload),
      themeId: loaded.theme.id,
      appearance: loaded.theme.appearance,
      ui: loaded.theme.ui,
      colorMode: loaded.theme.colorMode,
      explicitColorKeys: loaded.theme.explicitColorKeys,
      hasColors: !!loaded.theme.colors && typeof loaded.theme.colors === "object",
      hasPalette: Object.hasOwn(loaded.theme, "palette"),
      art: loaded.theme.art,
      palette: loaded.theme.palette,
      artMetadata: loaded.theme.artMetadata ?? null,
      media: loaded.theme.media,
      safeCssStatus: loaded.safeCssStatus,
    }));
  } else if (options.mode === "begin-operation") await runBeginOperation(options);
  else if (options.mode === "finish-operation") await runFinishOperation(options);
  else if (options.mode === "watch") await runWatch(options);
  else await runOneShot(options);
}
