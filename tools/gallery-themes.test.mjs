import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  DEFAULT_LICENSE, GALLERY_KEYS, MIN_CLIENT_VERSION, buildGalleryThemes, createStoredZip, parseCliArgs,
} from "./build-gallery-themes.mjs";
import { compileSafeCss, validateSafeCss } from "../runtime/safe-css-validator.mjs";

const { crc32, deflateSync } = zlib;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GALLERY = path.join(ROOT, "themes", "gallery");
const EVIDENCE = path.join(ROOT, ".local-evidence", "gallery-build");
const BUILDER = path.join(ROOT, "tools", "build-gallery-themes.mjs");
const VALIDATOR = path.join(ROOT, "runtime", "theme-package-validator.mjs");
const INJECTOR = path.join(ROOT, "windows", "scripts", "injector.mjs");
const WINDOWS_VERSION = (await fs.readFile(path.join(ROOT, "windows", "VERSION"), "utf8")).trim();
const FIXED_INPUT = "2026-12-24T00:00:00Z";
const FIXED = new Date(FIXED_INPUT).toISOString();
const THEMES = [
  { key: "rose", name: "粉色玫瑰 · Rose Whisper", accent: "#ff8fb8", fy: 0.45, rgb: [238, 143, 176] },
  { key: "fortune", name: "财神打工 · Fortune At Work", accent: "#f6c453", fy: 0.48, rgb: [214, 146, 52] },
  { key: "coral", name: "红白科幻 · Coral Future", accent: "#ff5b57", fy: 0.42, rgb: [235, 72, 68] },
  { key: "sage", name: "鼠尾草绿 · Sage Atelier", accent: "#a9c89b", fy: 0.46, rgb: [142, 174, 132] },
  { key: "sketch", name: "灵感小宇宙 · Idea Cosmos", accent: "#ffd43b", fy: 0.47, rgb: [250, 206, 62] },
  { key: "violet", name: "紫夜星光 · Violet Starlight", accent: "#bf8cff", fy: 0.45, rgb: [118, 88, 205] },
  { key: "cyan", name: "青蓝虚拟歌姬 · Azure Diva", accent: "#4fe5e1", fy: 0.45, rgb: [66, 190, 213] },
  { key: "noir", name: "黑金舞台 · Noir Stage", accent: "#d7b56d", fy: 0.46, rgb: [128, 95, 54] },
];

await fs.mkdir(EVIDENCE, { recursive: true });
const RUN_ROOT = await fs.mkdtemp(path.join(EVIDENCE, "run-"));

function makePng(width, height, [r, g, b]) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = y * stride + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  const chunk = (type, data) => {
    const kind = Buffer.from(type, "ascii");
    const output = Buffer.alloc(data.length + 12);
    output.writeUInt32BE(data.length, 0);
    kind.copy(output, 4);
    data.copy(output, 8);
    output.writeUInt32BE(crc32(Buffer.concat([kind, data])), data.length + 8);
    return output;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const FIXTURE_PNG = makePng(160, 90, [180, 150, 135]);

async function copyFixtures(destination, omitImageFor = null) {
  await fs.mkdir(destination, { recursive: true });
  for (const { key } of THEMES) {
    const source = path.join(GALLERY, key);
    const target = path.join(destination, key);
    await fs.mkdir(target, { recursive: true });
    await fs.copyFile(path.join(source, "theme.json"), path.join(target, "theme.json"));
    await fs.copyFile(path.join(source, "theme.css"), path.join(target, "theme.css"));
    if (key !== omitImageFor) await fs.writeFile(path.join(target, "background.png"), FIXTURE_PNG);
  }
}

function runNode(script, args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
}

function assertOk(result, label) {
  assert.equal(result.status, 0, label + " failed\nstdout:\n" + result.stdout + "\nstderr:\n" + result.stderr);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function readZip(buffer) {
  let eocd = buffer.length - 22;
  while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1;
  assert.ok(eocd >= Math.max(0, buffer.length - 22 - 0xffff), "ZIP EOCD is missing");
  assert.deepEqual(
    [buffer.readUInt16LE(eocd + 4), buffer.readUInt16LE(eocd + 6), buffer.readUInt16LE(eocd + 20)],
    [0, 0, 0],
  );
  const count = buffer.readUInt16LE(eocd + 10);
  assert.equal(buffer.readUInt16LE(eocd + 8), count);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  assert.equal(directoryOffset + directorySize, eocd);
  const entries = new Map();
  let cursor = directoryOffset;
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50, "central header signature");
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const checksum = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    assert.deepEqual([flags, method, compressedSize], [0x0800, 0, size], name + " ZIP flags/method");
    assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50, "local header signature");
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const dataStart = localOffset + 30 + localNameLength + buffer.readUInt16LE(localOffset + 28);
    assert.equal(
      buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString("utf8"),
      name,
    );
    const data = buffer.subarray(dataStart, dataStart + size);
    assert.equal(crc32(data), checksum, "CRC mismatch for " + name);
    assert.equal(entries.has(name), false, "duplicate ZIP entry: " + name);
    entries.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(cursor, directoryOffset + directorySize);
  return entries;
}

function cssRules(css) {
  return new Map([...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => [match[1].trim(), match[2]]));
}

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map((value) => {
    const channel = Number.parseInt(value, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(left, right) {
  const high = Math.max(luminance(left), luminance(right));
  const low = Math.min(luminance(left), luminance(right));
  return (high + 0.05) / (low + 0.05);
}

test("eight concise themes omit fixed colors and keep right-side art metadata", async () => {
  const entries = await fs.readdir(GALLERY, { withFileTypes: true });
  assert.ok(entries.every((entry) => entry.isDirectory()));
  assert.deepEqual(entries.map((entry) => entry.name).sort(), [...GALLERY_KEYS].sort());
  assert.deepEqual([...GALLERY_KEYS], THEMES.map(({ key }) => key));
  const taglines = new Set();
  for (const spec of THEMES) {
    const theme = JSON.parse(await fs.readFile(path.join(GALLERY, spec.key, "theme.json"), "utf8"));
    assert.deepEqual(
      Object.keys(theme).sort(),
      ["appearance", "art", "id", "image", "name", "schemaVersion", "tagline", "ui"],
    );
    assert.deepEqual(
      [theme.schemaVersion, theme.id, theme.name, theme.image, theme.appearance, theme.ui],
      [1, "gallery-" + spec.key, spec.name, "background.png", "auto", "full"],
    );
    assert.match(theme.name, /[\u3400-\u9fff]/u);
    assert.deepEqual(theme.art, { focusX: 0.75, focusY: spec.fy, safeArea: "left", taskMode: "ambient" });
    assert.equal(Object.hasOwn(theme, "colors"), false);
    assert.equal(Object.hasOwn(theme, "palette"), false);
    assert.ok(theme.tagline.length > 0 && theme.tagline.length <= 24 && !taglines.has(theme.tagline));
    taglines.add(theme.tagline);
  }
});

test("production renderer detects light/dark and derives adaptive palettes from artwork color", async () => {
  const renderer = await fs.readFile(path.join(ROOT, "runtime", "renderer-inject.js"), "utf8");
  const start = renderer.indexOf("  const clamp = ");
  const end = renderer.indexOf("  const resolvedShell = ", start);
  assert.ok(start > 0 && end > start);
  const runtime = new Function(
    "document",
    "window",
    renderer.slice(start, end) + "\nreturn { detectShellAppearance, makeAdaptivePalette };",
  )(
    {
      documentElement: {
        getAttribute: () => nativeTheme,
        classList: { contains: (name) => classes.has(name) },
      },
    },
    { matchMedia: () => ({ matches: mediaDark }) },
  );
  let nativeTheme = null;
  let mediaDark = false;
  const classes = new Set();
  assert.deepEqual(
    [runtime.detectShellAppearance()],
    ["light"],
  );
  nativeTheme = "dark";
  assert.equal(runtime.detectShellAppearance(), "dark");
  nativeTheme = "light";
  assert.equal(runtime.detectShellAppearance(), "light");
  nativeTheme = null;
  classes.add("electron-dark");
  assert.equal(runtime.detectShellAppearance(), "dark");
  classes.clear();
  classes.add("electron-light");
  assert.equal(runtime.detectShellAppearance(), "light");
  classes.clear();
  mediaDark = true;
  assert.equal(runtime.detectShellAppearance(), "dark");
  mediaDark = false;
  assert.equal(runtime.detectShellAppearance(), "light");

  const accents = new Set();
  for (const theme of THEMES) {
    const sample = { r: theme.rgb[0], g: theme.rgb[1], b: theme.rgb[2] };
    const light = runtime.makeAdaptivePalette(sample, "light");
    const dark = runtime.makeAdaptivePalette(sample, "dark");
    for (const key of ["background", "panel", "panelAlt", "text", "muted"]) {
      assert.notEqual(light[key], dark[key], theme.key + " should adapt " + key);
    }
    assert.ok(luminance(light.background) > 0.75 && luminance(dark.background) < 0.12);
    for (const palette of [light, dark]) {
      for (const surface of [palette.panel, palette.panelAlt]) {
        assert.ok(contrast(palette.text, surface) >= 4.5, theme.key + " text contrast");
        assert.ok(contrast(palette.muted, surface) >= 3, theme.key + " muted contrast");
      }
    }
    assert.equal(accents.has(light.accent), false, theme.key + " needs a distinct artwork hue");
    accents.add(light.accent);
  }
});

test("Safe CSS keeps only light frosted sidebar, composer, and dialog adaptation", async () => {
  const accents = new Set();
  for (const theme of THEMES) {
    const css = await fs.readFile(path.join(GALLERY, theme.key, "theme.css"), "utf8");
    const validation = validateSafeCss(css);
    assert.equal(validation.status, "validated");
    assert.deepEqual([validation.ruleCount, validation.bytes < 2048], [5, true]);
    assert.ok(validation.declarationCount >= 24);
    assert.doesNotMatch(
      css,
      /font-family|font-size|font-weight|line-height|letter-spacing|data-theme|data-dream-shell|prefers-color-scheme|@media|light-dark/i,
    );
    assert.match(compileSafeCss(css), /@layer dreamskin-community \{/);
    const rules = cssRules(css);
    assert.equal(rules.has('[data-ds-part="root"]'), false);
    assert.equal(rules.has('[data-ds-part="main"]'), false);
    for (const part of ["sidebar", "composer", "dialog"]) {
      const body = rules.get('[data-ds-part="' + part + '"]');
      assert.ok(body, theme.key + " missing " + part);
      const expected = part === "sidebar" ? "var(--ds-theme-color-panel)" : "var(--ds-theme-color-panel-alt)";
      assert.ok(body.includes("background-color: " + expected + ";"));
      assert.match(body, /color:\s*var\(--ds-theme-color-text\);/);
      const blur = /backdrop-filter:\s*blur\((\d+)px\);/.exec(body);
      assert.ok(blur && Number(blur[1]) >= 8 && Number(blur[1]) <= 15);
      assert.equal(body.includes("box-shadow"), false);
    }
    const sidebar = rules.get('[data-ds-part="sidebar"]');
    assert.match(sidebar, /border-radius:\s*0px;/, "Attached sidebars must meet the frame at square corners");
    assert.doesNotMatch(sidebar, /border-(?:top|bottom)-right-radius:/);
    assert.match(rules.get('[data-ds-part="composer"]'), /border-radius:\s*[1-9]\d*px;/);
    const channels = theme.accent.slice(1).match(/../g).map((hex) => parseInt(hex, 16));
    assert.ok(sidebar.includes("border-right-color: rgba(" + channels.join(", ") + ", 0.26);"),
      "Sidebar dividers use a subdued version of each theme accent");
    assert.match(rules.get('[data-ds-part="composer"]:hover'), new RegExp("border-color:\\s*" + theme.accent));
    const focus = rules.get('[data-ds-part="composer"]:focus-visible');
    assert.match(focus, new RegExp("border-color:\\s*" + theme.accent));
    assert.match(focus, /box-shadow:\s*0 0 0 2px rgba\(/);
    assert.match(rules.get('[data-ds-part="dialog"]'), new RegExp("border-color:\\s*" + theme.accent));
    assert.deepEqual(
      [...css.matchAll(/background-color:\s*([^;]+);/g)].map((match) => match[1].trim()),
      ["var(--ds-theme-color-panel)", "var(--ds-theme-color-panel-alt)", "var(--ds-theme-color-panel-alt)"],
    );
    assert.ok(css.toLowerCase().includes(theme.accent) && !accents.has(theme.accent));
    accents.add(theme.accent);
  }
});

test("builder emits eight flat official Windows ZIPs that load in auto color mode", async () => {
  const source = path.join(RUN_ROOT, "official-source");
  const output = path.join(RUN_ROOT, "official-output");
  await copyFixtures(source);
  const archives = await buildGalleryThemes({ sourceDir: source, outputDir: output, createdAt: FIXED_INPUT });
  assert.equal(archives.length, THEMES.length);
  assert.deepEqual((await fs.readdir(output)).sort(), THEMES.map(({ key }) => "gallery-" + key + ".zip").sort());
  for (const [index, spec] of THEMES.entries()) {
    const archive = archives[index];
    assert.deepEqual([archive.zipName, archive.id], ["gallery-" + spec.key + ".zip", "gallery-" + spec.key]);
    const zipBytes = await fs.readFile(path.join(output, archive.zipName));
    assert.deepEqual([archive.bytes, archive.sha256], [zipBytes.length, sha256(zipBytes)]);
    const entries = readZip(zipBytes);
    assert.deepEqual([...entries.keys()].sort(), ["background.png", "manifest.json", "theme.css", "theme.json"]);
    assert.deepEqual(entries.get("theme.json"), await fs.readFile(path.join(source, spec.key, "theme.json")));
    assert.deepEqual(entries.get("theme.css"), await fs.readFile(path.join(source, spec.key, "theme.css")));
    assert.deepEqual(entries.get("background.png"), FIXTURE_PNG);
    const manifest = JSON.parse(entries.get("manifest.json").toString("utf8"));
    assert.deepEqual(
      [
        manifest.packageVersion, manifest.skinApiVersion, manifest.themeId, manifest.version,
        manifest.minClientVersion, manifest.license, manifest.createdAt, manifest.provenance.aiGenerated,
      ],
      [1, 1, "gallery-" + spec.key, "1.0.0", MIN_CLIENT_VERSION, DEFAULT_LICENSE, FIXED, true],
    );
    assert.deepEqual(manifest.platforms, ["windows"]);
    assert.deepEqual(manifest.capabilities, ["background", "tokens", "safe-css"]);
    assert.match(manifest.provenance.summary, /rights before redistribution/i);
    assert.deepEqual(
      manifest.files.map(({ path: filePath, mediaType }) => [filePath, mediaType]),
      [["theme.json", "application/json"], ["background.png", "image/png"], ["theme.css", "text/css"]],
    );
    for (const file of manifest.files) {
      const bytes = entries.get(file.path);
      assert.deepEqual([file.bytes, file.sha256], [bytes.length, sha256(bytes)]);
    }
    const extracted = path.join(RUN_ROOT, "extracted", spec.key);
    await fs.mkdir(extracted, { recursive: true });
    for (const [name, bytes] of entries) await fs.writeFile(path.join(extracted, name), bytes);
    const stage = path.join(RUN_ROOT, "stage", spec.key);
    await fs.mkdir(stage, { recursive: true });
    const validation = runNode(VALIDATOR, [
      "--source", extracted, "--stage", stage, "--platform", "windows", "--client-version", MIN_CLIENT_VERSION,
    ]);
    assertOk(validation, spec.key + " package validation");
    assert.deepEqual(JSON.parse(validation.stdout), {
      format: "official", image: "background.png", safeCssStatus: "validated", signatureIgnored: false,
    });
    const load = runNode(INJECTOR, ["--check-payload", "--theme-dir", extracted]);
    assertOk(load, spec.key + " Windows payload check");
    const check = JSON.parse(load.stdout.trim());
    assert.deepEqual(
      [check.pass, check.version, check.themeId, check.appearance, check.ui, check.safeCssStatus],
      [true, WINDOWS_VERSION, "gallery-" + spec.key, "auto", "full", "validated"],
    );
    assert.deepEqual([check.colorMode, check.explicitColorKeys, check.hasPalette], ["auto", [], false]);
    assert.deepEqual(
      [check.art.focusX, check.art.safeArea, check.art.taskMode],
      [0.75, "left", "ambient"],
    );
  }
});

test("CLI honors output/license options and stored ZIP writer stays deterministic and strict", async () => {
  const help = runNode(BUILDER, ["--help"]);
  assertOk(help, "builder help");
  assert.match(help.stdout, /--output <dir>/);
  assert.equal(parseCliArgs(["--help"]).help, true);
  const parsed = parseCliArgs([
    "--source", "fixture", "--output=" + path.join("tmp", "out"),
    "--created-at", FIXED_INPUT, "--license", "MIT",
  ]);
  assert.deepEqual(
    [parsed.sourceDir, parsed.outputDir, parsed.createdAt, parsed.license],
    [path.resolve("fixture"), path.resolve("tmp", "out"), FIXED_INPUT, "MIT"],
  );
  assert.throws(() => parseCliArgs(["--output"]), /Missing value for --output/);
  assert.throws(() => parseCliArgs(["--output="]), /Missing value for --output/);
  assert.throws(() => parseCliArgs(["--unknown"]), /Unknown argument: --unknown/);
  assert.throws(() => parseCliArgs(["--license", "MIT", "--license", "ISC"]), /Repeated argument/);

  const source = path.join(RUN_ROOT, "cli-source");
  const output = path.join(RUN_ROOT, "cli-output", "nested");
  await copyFixtures(source);
  const result = runNode(BUILDER, [
    "--source", source, "--output", output, "--created-at", FIXED_INPUT, "--license", "MIT",
  ]);
  assertOk(result, "builder CLI");
  const summary = JSON.parse(result.stdout.trim());
  assert.deepEqual([summary.outputDir, summary.count], [path.resolve(output), 8]);
  for (const archive of summary.archives) {
    const bytes = await fs.readFile(path.join(output, archive.zipName));
    assert.deepEqual([archive.bytes, archive.sha256], [bytes.length, sha256(bytes)]);
  }
  const rose = readZip(await fs.readFile(path.join(output, "gallery-rose.zip")));
  const manifest = JSON.parse(rose.get("manifest.json").toString("utf8"));
  assert.deepEqual([manifest.license, manifest.createdAt], ["MIT", FIXED]);

  assert.throws(() => createStoredZip([
    { name: "theme.json", data: "one" }, { name: "theme.json", data: "two" },
  ]), /ZIP entry repeats: theme\.json/);
  assert.throws(() => createStoredZip([{ name: "../theme.json", data: "x" }]), /archive root/);
  assert.throws(() => createStoredZip([{ name: "nested/theme.json", data: "x" }]), /archive root/);
  assert.throws(() => createStoredZip([{ name: "nested\\theme.json", data: "x" }]), /archive root/);
  assert.throws(() => createStoredZip([]), /between 1 and 65535 files/);
  const first = createStoredZip([{ name: "主题.txt", data: "ok" }], { createdAt: FIXED_INPUT });
  const second = createStoredZip([{ name: "主题.txt", data: Buffer.from("ok") }], { createdAt: FIXED_INPUT });
  assert.deepEqual(first, second);
  assert.equal(readZip(first).get("主题.txt").toString("utf8"), "ok");
});

test("builder rejects explicit colors, missing or fake images, unsafe output, and bad dates", async () => {
  const source = path.join(RUN_ROOT, "negative-source");
  const output = path.join(RUN_ROOT, "negative-output");
  await copyFixtures(source);
  const rosePath = path.join(source, "rose", "theme.json");
  const rose = JSON.parse(await fs.readFile(rosePath, "utf8"));
  rose.colors = { accent: "#ff8fb8" };
  await fs.writeFile(rosePath, JSON.stringify(rose));
  await assert.rejects(
    () => buildGalleryThemes({ sourceDir: source, outputDir: output, createdAt: FIXED_INPUT }),
    /must omit colors/,
  );
  await assert.rejects(fs.access(output));
  await fs.copyFile(path.join(GALLERY, "rose", "theme.json"), rosePath);

  await fs.writeFile(path.join(source, "fortune", "background.png"), Buffer.from("not a png"));
  await assert.rejects(
    () => buildGalleryThemes({ sourceDir: source, outputDir: output, createdAt: FIXED_INPUT }),
    /fortune\/background\.png is not a PNG image/,
  );
  await assert.rejects(fs.access(output));
  const nested = path.join(source, "dist");
  await assert.rejects(
    () => buildGalleryThemes({ sourceDir: source, outputDir: nested, createdAt: FIXED_INPUT }),
    /outside themes\/gallery/,
  );
  await assert.rejects(fs.access(nested));

  const missing = path.join(RUN_ROOT, "missing-source");
  await copyFixtures(missing, "rose");
  await assert.rejects(
    () => buildGalleryThemes({ sourceDir: missing, outputDir: output, createdAt: FIXED_INPUT }),
    /rose\/background\.png.*missing/,
  );
  await assert.rejects(fs.access(output));
  const badDate = runNode(BUILDER, ["--source", source, "--output", output, "--created-at", "not-a-date"]);
  assert.notEqual(badDate.status, 0);
  assert.match(badDate.stderr, /createdAt must be an RFC3339 date-time/);
  await assert.rejects(fs.access(output));
});

test.after(async () => {
  await fs.rm(RUN_ROOT, { recursive: true, force: true });
  await fs.rmdir(EVIDENCE).catch(() => {});
});