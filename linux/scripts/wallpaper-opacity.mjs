import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { themePreferencesPath } from "../assets/theme-preferences.mjs";

export const DEFAULT_WALLPAPER_OPACITY = 1;
export const WALLPAPER_OPACITY_KEY = "wallpaperOpacity";
const MAX_PREFERENCES_BYTES = 256 * 1024;
const warned = new Set();

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isUnitInterval = (value) => typeof value === "number" && Number.isFinite(value)
  && value >= 0 && value <= 1;
const hasControlCharacters = (value) => /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value);

export function normalizeAuthoredWallpaperOpacity(raw, label = "theme.json") {
  if (!isPlainObject(raw)) throw new Error(`${label} has an invalid theme config`);
  const rawMedia = isPlainObject(raw.media) ? raw.media : {};
  if (!Object.hasOwn(rawMedia, "opacity") || rawMedia.opacity === undefined) {
    return DEFAULT_WALLPAPER_OPACITY;
  }
  if (!isUnitInterval(rawMedia.opacity)) {
    throw new Error(`${label} has an invalid media.opacity field`);
  }
  // Linux only supports image wallpapers. The caller copies just this
  // validated number into the payload, so video/stream fields in a cross-
  // platform theme.json can never reach the renderer as a stream contract.
  return rawMedia.opacity;
}

export function parseWallpaperOpacityPercent(value) {
  let percent;
  if (typeof value === "number") {
    percent = value;
  } else if (typeof value === "string"
    && /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(value)) {
    percent = Number(value);
  } else {
    throw new Error("Wallpaper opacity must be a number between 0 and 100.");
  }
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new Error("Wallpaper opacity must be a number between 0 and 100.");
  }
  return Math.round(percent * 100) / 10000;
}

export function formatWallpaperOpacityPercent(fraction) {
  if (!isUnitInterval(fraction)) throw new Error("Invalid wallpaper opacity value.");
  const percent = Math.round(fraction * 10000) / 100;
  return String(percent);
}

async function readBoundedJson(preferencesPath) {
  let handle;
  try {
    handle = await fs.open(
      preferencesPath,
      fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0),
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code === "ELOOP") {
      const linked = new Error("Theme preferences must not be a symbolic link");
      linked.code = "ELOOP";
      throw linked;
    }
    throw error;
  }
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size < 1 || before.size > MAX_PREFERENCES_BYTES) {
      throw new Error("Theme preferences must be a regular file up to 256 KiB");
    }
    const bytes = Buffer.alloc(MAX_PREFERENCES_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await handle.read(bytes, length, bytes.length - length, null);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    const after = await handle.stat();
    if (length > MAX_PREFERENCES_BYTES || length !== before.size
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new Error("Theme preferences must be a regular file up to 256 KiB");
    }
    try {
      return JSON.parse(bytes.subarray(0, length).toString("utf8"));
    } catch {
      throw new Error("Theme preferences are not valid JSON");
    }
  } finally {
    await handle.close();
  }
}

function validatePreferencesDocument(data) {
  if (!isPlainObject(data) || data.schemaVersion !== 1 || !isPlainObject(data.themes)) {
    throw new Error("Theme preferences have an unsupported schema");
  }
  if (data[WALLPAPER_OPACITY_KEY] !== undefined) {
    if (!isPlainObject(data[WALLPAPER_OPACITY_KEY])) {
      throw new Error(`${WALLPAPER_OPACITY_KEY} in theme preferences must be an object`);
    }
    for (const [themeId, value] of Object.entries(data[WALLPAPER_OPACITY_KEY])) {
      if (!isUnitInterval(value)) {
        throw new Error(`Invalid wallpaper opacity preference for ${themeId}`);
      }
    }
  }
  return data;
}

export async function readWallpaperOpacityPreference(themeId, {
  preferencesPath = themePreferencesPath("linux"),
  warn = (message) => console.error(message),
} = {}) {
  if (typeof themeId !== "string" || !themeId) return undefined;
  try {
    const data = await readBoundedJson(preferencesPath);
    if (data === null) return undefined;
    validatePreferencesDocument(data);
    const map = data[WALLPAPER_OPACITY_KEY] || {};
    if (!Object.hasOwn(map, themeId)) return undefined;
    warned.delete(preferencesPath);
    return map[themeId];
  } catch (error) {
    if (error?.code !== "ENOENT" && !warned.has(preferencesPath)) {
      warned.add(preferencesPath);
      warn("[dream-skin] Local wallpaper opacity preference unavailable or invalid; using the theme wallpaper opacity.");
    }
    return undefined;
  }
}

async function readPreferencesDocument(preferencesPath) {
  const data = await readBoundedJson(preferencesPath);
  if (data === null) {
    return { schemaVersion: 1, themes: {}, [WALLPAPER_OPACITY_KEY]: {} };
  }
  const validated = validatePreferencesDocument(data);
  if (validated[WALLPAPER_OPACITY_KEY] === undefined) validated[WALLPAPER_OPACITY_KEY] = {};
  return validated;
}

export async function saveWallpaperOpacityPreference(themeId, opacity, {
  preferencesPath = themePreferencesPath("linux"),
} = {}) {
  if (typeof themeId !== "string" || !themeId || Array.from(themeId).length > 80
    || hasControlCharacters(themeId)) {
    throw new Error("Active theme id is missing or invalid");
  }
  const remove = opacity === null;
  if (!remove && !isUnitInterval(opacity)) {
    throw new Error("Wallpaper opacity must be a number between 0 and 1");
  }
  const nextValue = remove ? null : Math.round(opacity * 10000) / 10000;
  const existing = await fs.lstat(preferencesPath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1)) {
    throw new Error("Refusing to replace linked or non-regular theme preferences");
  }
  const document = await readPreferencesDocument(preferencesPath);
  const map = Object.assign(Object.create(null), document[WALLPAPER_OPACITY_KEY]);
  if (remove) delete map[themeId];
  else map[themeId] = nextValue;
  document[WALLPAPER_OPACITY_KEY] = map;
  const serialized = `${JSON.stringify(document, null, 2)}\n`;
  if (Buffer.byteLength(serialized) > MAX_PREFERENCES_BYTES) {
    throw new Error("Theme preferences would exceed 256 KiB");
  }
  const directory = path.dirname(path.resolve(preferencesPath));
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.theme-preferences-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temporary, "wx", 0o600);
    await handle.writeFile(serialized);
    await handle.sync();
    await handle.close();
    handle = null;
    const current = await fs.lstat(preferencesPath).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (Boolean(current) !== Boolean(existing)
      || (current && (current.dev !== existing.dev || current.ino !== existing.ino
        || current.size !== existing.size || current.mtimeMs !== existing.mtimeMs))) {
      throw new Error("Theme preferences changed before publication");
    }
    await fs.rename(temporary, preferencesPath);
  } finally {
    await handle?.close();
    await fs.rm(temporary, { force: true });
  }
  return nextValue;
}

async function readActiveTheme(stateRoot) {
  const themePath = path.join(path.resolve(stateRoot), "theme", "theme.json");
  let raw;
  try {
    raw = await fs.readFile(themePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("No active theme. Apply an image theme first.");
    throw error;
  }
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error("Active theme.json is not valid JSON");
  }
  if (!isPlainObject(config)) {
    throw new Error("Active theme.json has an invalid id");
  }
  let id = "custom";
  if (config.id !== undefined) {
    if (typeof config.id !== "string" || Array.from(config.id).length > 80
      || hasControlCharacters(config.id)) {
      throw new Error("Active theme.json has an invalid id");
    }
    id = config.id.trim() || "custom";
  }
  return {
    id,
    authoredOpacity: normalizeAuthoredWallpaperOpacity(config, "Active theme.json"),
  };
}

async function showStatus(stateRoot, preferencesPath) {
  const active = await readActiveTheme(stateRoot);
  let override;
  let warning = null;
  try {
    const document = await readPreferencesDocument(preferencesPath);
    const map = document[WALLPAPER_OPACITY_KEY];
    if (Object.hasOwn(map, active.id)) override = map[active.id];
  } catch (error) {
    warning = error.message;
  }
  const effective = override ?? active.authoredOpacity;
  const source = override !== undefined ? "已自定义" : "跟随主题默认";
  console.log(`壁纸浓度：${formatWallpaperOpacityPercent(effective)}%（当前主题：${active.id}，${source}）`);
  if (warning) {
    console.error(`[dream-skin] 本地壁纸浓度偏好无效，已回退到主题默认：${warning}`);
  }
}

const WALLPAPER_USAGE = "Usage: dreamskin wallpaper status | set <0-100> | reset";

async function main(argv) {
  if (argv[0] !== "--state-root" || !argv[1] || argv[1].startsWith("--")) {
    throw new Error("Expected --state-root <directory>");
  }
  const stateRoot = argv[1];
  const args = argv.slice(2);
  if (args.some((arg) => arg.startsWith("--"))) throw new Error("Unknown option");
  const action = args[0];
  const preferencesPath = themePreferencesPath("linux");
  if (action === "status") {
    if (args.length !== 1) throw new Error(WALLPAPER_USAGE);
    await showStatus(stateRoot, preferencesPath);
    return;
  }
  if (action === "reset") {
    if (args.length !== 1) throw new Error(WALLPAPER_USAGE);
    const active = await readActiveTheme(stateRoot);
    await saveWallpaperOpacityPreference(active.id, null, { preferencesPath });
    console.log(`壁纸浓度已恢复主题默认 ${formatWallpaperOpacityPercent(active.authoredOpacity)}%（当前主题：${active.id}）。正在换肤时自动应用；暂停时保持暂停，下次启动时生效。`);
    return;
  }
  if (action !== "set" || args.length !== 2) throw new Error(WALLPAPER_USAGE);
  const parsed = parseWallpaperOpacityPercent(args[1]);
  const active = await readActiveTheme(stateRoot);
  const saved = await saveWallpaperOpacityPreference(active.id, parsed, { preferencesPath });
  console.log(`壁纸浓度已设为 ${formatWallpaperOpacityPercent(saved)}%（当前主题：${active.id}）。正在换肤时自动应用；暂停时保持暂停，下次启动时生效。`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
