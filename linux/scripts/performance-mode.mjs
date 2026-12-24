import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { themePreferencesPath } from "../assets/theme-preferences.mjs";

export const PERFORMANCE_MODE_FILENAME = "performance-mode.json";
export const PERFORMANCE_MODES = Object.freeze(["smooth", "balanced", "saver"]);
export const DEFAULT_PERFORMANCE_MODE = "smooth";
export const PERFORMANCE_MODE_LABELS = Object.freeze({
  smooth: "流畅",
  balanced: "均衡",
  saver: "节能",
});
const MAX_BYTES = 1024;
const PERFORMANCE_USAGE = "Usage: dreamskin performance status | smooth | balanced | saver | set <mode> | reset";

export function normalizePerformanceMode(value) {
  return PERFORMANCE_MODES.includes(value) ? value : DEFAULT_PERFORMANCE_MODE;
}

export function validatePerformanceModeDocument(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || value.schemaVersion !== 1 || !PERFORMANCE_MODES.includes(value.mode)) {
    throw new Error("Invalid performance mode settings");
  }
  return { schemaVersion: 1, mode: value.mode };
}

export function performanceModePath(preferencesPath = themePreferencesPath("linux")) {
  return path.join(path.dirname(path.resolve(preferencesPath)), PERFORMANCE_MODE_FILENAME);
}

export async function readPerformanceModeSettings(filename) {
  if (!filename) return { mode: DEFAULT_PERFORMANCE_MODE, saved: false };
  let handle;
  try {
    handle = await fs.open(
      filename,
      fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0),
    );
  } catch (error) {
    if (error.code === "ENOENT") return { mode: DEFAULT_PERFORMANCE_MODE, saved: false };
    if (error.code === "ELOOP") {
      throw new Error("Performance mode settings must be a regular local file");
    }
    throw error;
  }
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new Error("Performance mode settings must be a regular local file");
    if (before.size > MAX_BYTES) throw new Error("Performance mode settings exceed 1024 bytes");
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const after = await handle.stat();
    if (bytesRead > MAX_BYTES) throw new Error("Performance mode settings exceed 1024 bytes");
    if (bytesRead !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new Error("Performance mode settings changed while reading");
    }
    let parsed;
    try {
      parsed = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8").replace(/^\uFEFF/, ""));
    } catch {
      throw new Error("Performance mode settings are not valid JSON");
    }
    const validated = validatePerformanceModeDocument(parsed);
    return { mode: validated.mode, saved: true };
  } finally {
    await handle.close();
  }
}

async function ensurePerformanceDirectory(directory) {
  const resolved = path.resolve(directory);
  const existing = await fs.lstat(resolved).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) {
    throw new Error("Performance mode state must not follow linked redirects");
  }
  await fs.mkdir(resolved, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(resolved);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("Performance mode state must not follow linked redirects");
  }
  return resolved;
}

// The Linux shell controller holds the existing cross-process theme-switch
// lock across the write. Publish a private file with rename so the injector
// observes either the previous complete mode or the next one.
export async function savePerformanceMode(mode, {
  preferencesPath = themePreferencesPath("linux"),
} = {}) {
  if (!PERFORMANCE_MODES.includes(mode)) throw new Error("Invalid performance mode");
  const normalized = { schemaVersion: 1, mode };
  const filename = performanceModePath(preferencesPath);
  const directory = path.dirname(filename);
  const existing = await fs.lstat(filename).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1)) {
    throw new Error("Refusing to replace linked or non-regular performance mode settings");
  }
  await ensurePerformanceDirectory(directory);
  const temporary = path.join(directory, `.performance-mode-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temporary, "wx", 0o600);
    await handle.writeFile(`${JSON.stringify(normalized, null, 2)}\n`);
    await handle.sync();
    await handle.close();
    handle = null;
    const current = await fs.lstat(filename).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (Boolean(current) !== Boolean(existing)
      || (current && (current.dev !== existing.dev || current.ino !== existing.ino
        || current.size !== existing.size || current.mtimeMs !== existing.mtimeMs))) {
      throw new Error("Performance mode settings changed before publication");
    }
    await fs.rename(temporary, filename);
  } finally {
    await handle?.close();
    await fs.rm(temporary, { force: true });
  }
  return mode;
}

function performanceLabel(mode) {
  return PERFORMANCE_MODE_LABELS[normalizePerformanceMode(mode)];
}

function savedMessage(mode, prefix) {
  return `${prefix} ${performanceLabel(mode)}（${mode}）。正在换肤时自动应用；暂停时保持暂停，下次启动时生效。`;
}

async function showStatus(preferencesPath) {
  const filename = performanceModePath(preferencesPath);
  let result;
  let warning = null;
  try {
    result = await readPerformanceModeSettings(filename);
  } catch (error) {
    warning = error.message;
    result = { mode: DEFAULT_PERFORMANCE_MODE, saved: false };
  }
  const mode = normalizePerformanceMode(result.mode);
  const source = warning
    ? "配置无效，已回退默认"
    : result.saved && mode !== DEFAULT_PERFORMANCE_MODE ? "已自定义" : "默认";
  console.log(`性能档位：${performanceLabel(mode)}（${mode}，${source}）`);
  if (warning) {
    console.error(`[dream-skin] 本地性能档位配置无效，已回退到默认的流畅档：${warning}`);
  }
}

async function main(argv) {
  const preferencesPath = themePreferencesPath("linux");
  if (argv.length === 0 || argv.some((arg) => arg.startsWith("-"))) {
    throw new Error(PERFORMANCE_USAGE);
  }
  const [command, ...rest] = argv;
  if (command === "status") {
    if (rest.length !== 0) throw new Error(PERFORMANCE_USAGE);
    await showStatus(preferencesPath);
    return;
  }
  if (command === "reset") {
    if (rest.length !== 0) throw new Error(PERFORMANCE_USAGE);
    const mode = await savePerformanceMode(DEFAULT_PERFORMANCE_MODE, { preferencesPath });
    console.log(savedMessage(mode, "性能档位已恢复默认："));
    return;
  }
  let mode;
  if (command === "set") {
    if (rest.length !== 1) throw new Error(PERFORMANCE_USAGE);
    [mode] = rest;
  } else {
    if (rest.length !== 0) throw new Error(PERFORMANCE_USAGE);
    mode = command;
  }
  if (!PERFORMANCE_MODES.includes(mode)) throw new Error(PERFORMANCE_USAGE);
  const saved = await savePerformanceMode(mode, { preferencesPath });
  console.log(savedMessage(saved, "性能档位已设为"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
