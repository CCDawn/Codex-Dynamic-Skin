import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";

// Local manager settings are serialized into the active theme so that a
// restored scene or a different renderer receives the same framing.
export function normalizeWallpaperFraming(value) {
  if (value === undefined) return undefined;
  if (!value || !["cover", "contain"].includes(value.mode) ||
      ![value.x, value.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
      !Number.isFinite(value.zoom) || value.zoom < 1 || value.zoom > 3) {
    throw new Error("Invalid wallpaperFraming");
  }
  return value.mode === "contain"
    ? { mode: "contain", zoom: 1, x: 0.5, y: 0.5 }
    : { mode: "cover", zoom: value.zoom, x: value.x, y: value.y };
}

export function themePreferencesPath(platform = process.platform, env = process.env, home = os.homedir()) {
  const stateRoot = platform === "win32"
    ? path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "CodexDreamSkin")
    : platform === "darwin"
      ? path.join(home, "Library", "Application Support", "CodexDreamSkinStudio")
      : path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "CodexDreamSkin");
  return path.join(stateRoot, "theme-preferences.json");
}

// This is a local, global preference. Never take a performance mode from
// downloaded theme metadata. A missing or damaged file preserves full motion.
export async function readPerformanceMode({ preferencesPath = themePreferencesPath() } = {}) {
  const file = path.join(path.dirname(preferencesPath), "performance-mode.json");
  let handle;
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 1024) return "smooth";
    handle = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0) | (fsConstants.O_NONBLOCK || 0));
    if (!(await handle.stat()).isFile()) return "smooth";
    const bytes = Buffer.alloc(1025);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead > 1024) return "smooth";
    const data = JSON.parse(bytes.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, ""));
    if (data?.schemaVersion === 1 && ["balanced", "saver"].includes(data.mode)) return data.mode;
  } catch {
    // Settings can be absent on first launch or mid-upgrade.
  } finally {
    await handle?.close();
  }
  return "smooth";
}

const MAX_BYTES = 256 * 1024;
const warned = new Set();
export async function readThemeTransparency(themeId, {
  preferencesPath = themePreferencesPath(),
  warn = (message) => console.error(message),
} = {}) {
  let handle;
  try {
    handle = await fs.open(preferencesPath, "r");
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("invalid preferences");
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await handle.read(bytes, length, bytes.length - length, null);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    if (length > MAX_BYTES) throw new Error("invalid preferences");
    const data = JSON.parse(bytes.subarray(0, length).toString("utf8"));
    if (data?.schemaVersion !== 1 || !data.themes || typeof data.themes !== "object" || Array.isArray(data.themes)) {
      throw new Error("invalid preferences");
    }
    if (!Object.hasOwn(data.themes, themeId)) return undefined;
    const value = data.themes[themeId]?.transparency;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
      throw new Error("invalid preferences");
    }
    warned.delete(preferencesPath);
    return value;
  } catch (error) {
    if (error.code !== "ENOENT" && !warned.has(preferencesPath)) {
      warned.add(preferencesPath);
      warn("[dream-skin] Local theme preferences unavailable or invalid; using theme transparency defaults.");
    }
    return undefined;
  } finally {
    await handle?.close();
  }
}
