#!/usr/bin/env node

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
export const REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), "..");
export const DEFAULT_SOURCE_DIR = path.join(REPO_ROOT, "themes", "gallery");
export const DEFAULT_OUTPUT_DIR = path.join(REPO_ROOT, "dist", "gallery-themes");
export const GALLERY_KEYS = Object.freeze([
  "rose", "fortune", "coral", "sage", "sketch", "violet", "cyan", "noir",
]);
export const MIN_CLIENT_VERSION = "1.10.2";
export const DEFAULT_LICENSE = "LicenseRef-All-Rights-Reserved";

const FILES = ["manifest.json", "theme.json", "background.png", "theme.css"];
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_ARCHIVE = 32 * 1024 * 1024;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const LICENSE = /^[A-Za-z0-9][A-Za-z0-9 .+()-]*$/;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
  return value >>> 0;
});

function fail(message) {
  throw new Error(message);
}

function requireValue(condition, message) {
  if (!condition) fail(message);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function normalizeCreatedAt(value) {
  const source = value === undefined ? new Date().toISOString() : String(value);
  requireValue(RFC3339.test(source) && Number.isFinite(Date.parse(source)), "createdAt must be an RFC3339 date-time");
  return new Date(source).toISOString();
}

function normalizeLicense(value) {
  const license = String(value ?? DEFAULT_LICENSE);
  requireValue(
    license && Array.from(license).length <= 64 && LICENSE.test(license),
    "license must be a short SPDX-style identifier (1-64 safe characters)",
  );
  return license;
}

async function readRegular(filePath, label, maxBytes = Number.MAX_SAFE_INTEGER) {
  let stat;
  try {
    stat = await fs.lstat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") fail(label + " is missing");
    throw error;
  }
  requireValue(stat.isFile() && !stat.isSymbolicLink(), label + " must be a regular file");
  requireValue(stat.size >= 1, label + " cannot be empty");
  requireValue(stat.size <= maxBytes, label + " exceeds " + maxBytes + " bytes");
  const bytes = await fs.readFile(filePath);
  requireValue(bytes.length === stat.size, label + " changed while being read");
  return bytes;
}

function parseTheme(bytes, key, label) {
  let text;
  let theme;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail(label + " is not valid UTF-8");
  }
  try {
    theme = JSON.parse(text);
  } catch {
    fail(label + " is not valid JSON");
  }
  requireValue(theme && typeof theme === "object" && !Array.isArray(theme), label + " must contain a JSON object");
  requireValue(theme.schemaVersion === 1, label + " must use schemaVersion 1");
  requireValue(theme.id === "gallery-" + key, label + " id must be gallery-" + key);
  requireValue(typeof theme.name === "string" && /[\u3400-\u9fff]/u.test(theme.name), label + " name must include Chinese");
  requireValue(theme.image === "background.png", label + " image must be background.png");
  requireValue(theme.appearance === "auto", label + " appearance must stay auto for both color modes");
  requireValue(theme.ui === "full", label + " ui must be full");
  requireValue(!Object.hasOwn(theme, "colors"), label + " must omit colors so runtime makeAdaptivePalette follows light and dark");
  requireValue(theme.art && typeof theme.art === "object" && !Array.isArray(theme.art), label + " art must be an object");
  requireValue(theme.art.focusX === 0.75, label + " art.focusX must be 0.75");
  requireValue(theme.art.safeArea === "left", label + " art.safeArea must be left");
  return theme;
}

function createManifest(key, createdAt, license, payloads) {
  const files = [["theme.json", "application/json"], ["background.png", "image/png"], ["theme.css", "text/css"]]
    .map(([name, mediaType]) => {
      const bytes = payloads.get(name);
      return { path: name, mediaType, bytes: bytes.length, sha256: sha256(bytes) };
    });
  return {
    packageVersion: 1,
    themeId: "gallery-" + key,
    version: "1.0.0",
    skinApiVersion: 1,
    minClientVersion: MIN_CLIENT_VERSION,
    platforms: ["windows"],
    capabilities: ["background", "tokens", "safe-css"],
    publisher: { id: "codex-dream-skin-gallery", displayName: "Codex Dream Skin Gallery" },
    license,
    provenance: {
      aiGenerated: true,
      summary: "Gallery concept artwork and styling; confirm artwork and likeness rights before redistribution.",
    },
    files,
    createdAt,
  };
}

function zipTimestamp(createdAt) {
  const date = new Date(createdAt);
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
}

function zipFields(size, fields) {
  return fields.reduce((buffer, [offset, width, value]) => {
    buffer[width === 4 ? "writeUInt32LE" : "writeUInt16LE"](value, offset);
    return buffer;
  }, Buffer.alloc(size));
}

export function createStoredZip(entries, { createdAt = new Date().toISOString() } = {}) {
  requireValue(Array.isArray(entries) && entries.length >= 1 && entries.length <= 0xffff,
    "ZIP entries must contain between 1 and 65535 files");
  const { time, date } = zipTimestamp(normalizeCreatedAt(createdAt));
  const seen = new Set();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = entry?.name;
    requireValue(typeof name === "string" && name.length > 0, "ZIP entry names must be non-empty strings");
    requireValue(path.posix.basename(name) === name && !/[\\/]/.test(name), "ZIP entry must live at archive root: " + name);
    requireValue(!seen.has(name), "ZIP entry repeats: " + name);
    seen.add(name);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    requireValue(data.length <= 0xffffffff, "ZIP entry is too large: " + name);
    const nameBytes = Buffer.from(name, "utf8");
    requireValue(nameBytes.length <= 0xffff, "ZIP entry name is too long: " + name);
    const checksum = crc32(data);
    const local = zipFields(30, [
      [0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x0800], [10, 2, time], [12, 2, date],
      [14, 4, checksum], [18, 4, data.length], [22, 4, data.length], [26, 2, nameBytes.length],
    ]);
    const central = zipFields(46, [
      [0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x0800], [12, 2, time], [14, 2, date],
      [16, 4, checksum], [20, 4, data.length], [24, 4, data.length], [28, 2, nameBytes.length], [42, 4, offset],
    ]);
    localParts.push(local, nameBytes, data);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
    requireValue(offset <= 0xffffffff, "ZIP archive exceeds the classic 32-bit layout limit");
  }
  const directory = Buffer.concat(centralParts);
  const end = zipFields(22, [
    [0, 4, 0x06054b50], [8, 2, entries.length], [10, 2, entries.length],
    [12, 4, directory.length], [16, 4, offset],
  ]);
  const archive = Buffer.concat([...localParts, directory, end]);
  requireValue(archive.length <= MAX_ARCHIVE, "ZIP archive exceeds the Windows importer's " + MAX_ARCHIVE + "-byte limit");
  return archive;
}

function validateSourceRoot(entries) {
  const names = entries.map((entry) => entry.name).sort();
  const expected = [...GALLERY_KEYS].sort();
  requireValue(names.length === expected.length && names.every((name, index) => name === expected[index]),
    "Gallery source must contain exactly: " + GALLERY_KEYS.join(", "));
  for (const entry of entries) {
    requireValue(entry.isDirectory() && !entry.isSymbolicLink(), "Gallery source entry must be a real directory: " + entry.name);
  }
}

function assertSafeOutput(sourceDir, outputDir) {
  const relative = path.relative(path.resolve(sourceDir), path.resolve(outputDir));
  const inside = relative === ""
    || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
  requireValue(!inside, "Output directory must be outside themes/gallery");
}

async function validatePackage(key, packageDir, root, clientVersion) {
  const stageDir = path.join(root, "validated", key);
  await fs.mkdir(stageDir, { recursive: true });
  const validator = path.join(REPO_ROOT, "runtime", "theme-package-validator.mjs");
  const result = spawnSync(
    process.execPath,
    [validator, "--source", packageDir, "--stage", stageDir, "--platform", "windows", "--client-version", clientVersion],
    { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = ((result.stderr || "") + " " + (result.stdout || "")).trim();
    fail(key + ": official package validation failed" + (detail ? ": " + detail : ""));
  }
  let report;
  try {
    report = JSON.parse(result.stdout.trim());
  } catch {
    fail(key + ": validator returned invalid JSON");
  }
  requireValue(report.format === "official" && report.image === "background.png"
    && report.safeCssStatus === "validated" && report.signatureIgnored === false,
  key + ": validator did not accept the official Safe CSS package");
  return stageDir;
}

async function writeArchives(outputDir, archives) {
  await fs.mkdir(outputDir, { recursive: true });
  const stat = await fs.lstat(outputDir);
  requireValue(stat.isDirectory() && !stat.isSymbolicLink(), "Output directory must be a real directory");
  for (const archive of archives) await fs.writeFile(path.join(outputDir, archive.zipName), archive.zipBytes);
}

export async function buildGalleryThemes({
  sourceDir = DEFAULT_SOURCE_DIR,
  outputDir = DEFAULT_OUTPUT_DIR,
  createdAt,
  license = DEFAULT_LICENSE,
} = {}) {
  const sourceRoot = path.resolve(sourceDir);
  const destinationRoot = path.resolve(outputDir);
  assertSafeOutput(sourceRoot, destinationRoot);
  const timestamp = normalizeCreatedAt(createdAt);
  const packageLicense = normalizeLicense(license);
  validateSourceRoot(await fs.readdir(sourceRoot, { withFileTypes: true }));
  const clientVersion = new TextDecoder().decode(
    await readRegular(path.join(REPO_ROOT, "windows", "VERSION"), "windows/VERSION", 64),
  ).trim();
  requireValue(/^\d+\.\d+\.\d+$/.test(clientVersion), "windows/VERSION is not semantic-version text");
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-gallery-build-"));
  try {
    const archives = [];
    for (const key of GALLERY_KEYS) {
      const label = "themes/gallery/" + key;
      const themeDir = path.join(sourceRoot, key);
      const [themeBytes, cssBytes, imageBytes] = await Promise.all([
        readRegular(path.join(themeDir, "theme.json"), label + "/theme.json", 1024 * 1024),
        readRegular(path.join(themeDir, "theme.css"), label + "/theme.css", 262144),
        readRegular(path.join(themeDir, "background.png"), label + "/background.png (real image required)", MAX_IMAGE),
      ]);
      requireValue(imageBytes.length >= PNG.length && imageBytes.subarray(0, PNG.length).equals(PNG),
        label + "/background.png is not a PNG image");
      const theme = parseTheme(themeBytes, key, label + "/theme.json");
      const payloads = new Map([
        ["theme.json", themeBytes],
        ["background.png", imageBytes],
        ["theme.css", cssBytes],
      ]);
      payloads.set("manifest.json", Buffer.from(
        JSON.stringify(createManifest(key, timestamp, packageLicense, payloads), null, 2) + "\n",
        "utf8",
      ));
      const packageDir = path.join(tempRoot, "packages", key);
      await fs.mkdir(packageDir, { recursive: true });
      await Promise.all([...payloads].map(([name, bytes]) => fs.writeFile(path.join(packageDir, name), bytes)));
      const stageDir = await validatePackage(key, packageDir, tempRoot, clientVersion);
      for (const name of FILES) {
        requireValue((await fs.readFile(path.join(stageDir, name))).equals(payloads.get(name)),
          key + ": runtime validator changed validated package bytes");
      }
      const zipBytes = createStoredZip(
        FILES.map((name) => ({ name, data: payloads.get(name) })),
        { createdAt: timestamp },
      );
      archives.push({ key, id: theme.id, name: theme.name, zipName: "gallery-" + key + ".zip", zipBytes });
    }
    await writeArchives(destinationRoot, archives);
    return archives.map((archive) => ({
      key: archive.key,
      id: archive.id,
      name: archive.name,
      zipName: archive.zipName,
      zipPath: path.join(destinationRoot, archive.zipName),
      bytes: archive.zipBytes.length,
      sha256: sha256(archive.zipBytes),
    }));
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

const CLI_OPTIONS = {
  "--source": "sourceDir",
  "--output": "outputDir",
  "--created-at": "createdAt",
  "--license": "license",
};

export function parseCliArgs(argv) {
  const options = {
    help: false,
    sourceDir: DEFAULT_SOURCE_DIR,
    outputDir: DEFAULT_OUTPUT_DIR,
    createdAt: undefined,
    license: DEFAULT_LICENSE,
  };
  const seen = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") {
      options.help = true;
      continue;
    }
    const equal = argument.startsWith("--") ? argument.indexOf("=") : -1;
    const flag = equal >= 0 ? argument.slice(0, equal) : argument;
    const property = CLI_OPTIONS[flag];
    requireValue(property, "Unknown argument: " + argument);
    requireValue(!seen.has(property), "Repeated argument: " + flag);
    seen.add(property);
    const value = equal >= 0 ? argument.slice(equal + 1) : argv[++index];
    requireValue(value !== undefined && value !== "" && !(equal < 0 && value.startsWith("--")),
      "Missing value for " + flag);
    options[property] = property === "sourceDir" || property === "outputDir" ? path.resolve(value) : value;
  }
  return options;
}

const USAGE = [
  "Usage: node tools/build-gallery-themes.mjs [options]",
  "Build eight official Windows ZIPs from themes/gallery/<key>/ with a real background.png.",
  "  --output <dir>       Write gallery-*.zip files here",
  "  --source <dir>       Override the gallery source directory",
  "  --created-at <time>  RFC3339 manifest and ZIP timestamp",
  "  --license <id>       Manifest license identifier",
  "  --help               Show this help",
].join("\n") + "\n";

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }
  const archives = await buildGalleryThemes(options);
  process.stdout.write(JSON.stringify({
    outputDir: path.resolve(options.outputDir),
    count: archives.length,
    archives,
  }, null, 2) + "\n");
}

if (path.resolve(process.argv[1] || "") === SCRIPT_PATH) {
  main().catch((error) => {
    process.stderr.write("build-gallery-themes: " + error.message + "\n");
    process.exitCode = 1;
  });
}