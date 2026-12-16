import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadTheme } from "../scripts/injector.mjs";

// The built-in linux/assets/theme.json is what first launch uses, so it must be
// the fork default (appearance "none", ui "wallpaper-only", fork wallpaper, no
// promo payload), survive the injector loader, and pass the staged theme
// package validator with the fork's key set.
const here = path.dirname(fileURLToPath(import.meta.url));
const linuxRoot = path.resolve(here, "..");
const projectRoot = path.resolve(linuxRoot, "..");
const defaultThemePath = path.join(linuxRoot, "assets", "theme.json");
const validator = path.join(linuxRoot, "assets", "theme-package-validator.mjs");
const injector = path.join(linuxRoot, "scripts", "injector.mjs");
const writer = path.join(linuxRoot, "scripts", "write-theme.mjs");
const tempRoot = await fs.mkdtemp(path.join("/tmp", "codex-dream-skin-fork-contract-"));

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(Object.assign(new Error(stderr || stdout || `${command} exited ${code}`), { stdout, stderr }));
    });
  });
}

function jsonBytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function fileEntry(filePath, mediaType, bytes) {
  return { path: filePath, mediaType, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

const themeCss = Buffer.from('[data-ds-part="composer"] { background-color: var(--ds-theme-color-panel); }\n', "utf8");

async function makeOfficialPackage(sourceDir, theme) {
  await fs.mkdir(sourceDir, { recursive: true });
  const imageData = await fs.readFile(path.join(linuxRoot, "assets", "blank.png"));
  const themeData = jsonBytes(theme);
  const manifest = {
    packageVersion: 1,
    themeId: theme.id,
    version: "1.0.0",
    skinApiVersion: 1,
    minClientVersion: "1.0.0",
    platforms: ["linux"],
    capabilities: ["background", "tokens", "safe-css"],
    publisher: { id: "dreamskin-studio", displayName: "DreamSkin Studio" },
    license: "CC0-1.0",
    provenance: { aiGenerated: false, summary: "Fork default contract package." },
    files: [
      fileEntry("theme.json", "application/json", themeData),
      fileEntry("background.png", "image/png", imageData),
      fileEntry("theme.css", "text/css", themeCss),
    ],
    createdAt: "2026-12-16T00:00:00Z",
  };
  await fs.writeFile(path.join(sourceDir, "manifest.json"), jsonBytes(manifest));
  await fs.writeFile(path.join(sourceDir, "theme.json"), themeData);
  await fs.writeFile(path.join(sourceDir, "background.png"), imageData);
  await fs.writeFile(path.join(sourceDir, "theme.css"), themeCss);
}

async function validatePackage(sourceDir, label) {
  const stage = path.join(tempRoot, `stage-${label}`);
  await fs.mkdir(stage, { recursive: true });
  const result = await run(process.execPath, [
    validator, "--source", sourceDir, "--stage", stage,
    "--platform", "linux", "--client-version", "1.9.2",
  ]);
  return JSON.parse(result.stdout);
}

const defaultTheme = JSON.parse(await fs.readFile(defaultThemePath, "utf8"));

assert.equal(defaultTheme.appearance, "none", "first-start default must not touch Codex appearance");
assert.equal(defaultTheme.ui, "wallpaper-only", "first-start default is wallpaper-only");
assert.equal(defaultTheme.image, "blank.png", "default wallpaper is the fork default image");
assert.equal(Object.hasOwn(defaultTheme, "promoUrl"), false, "promo link must not ship in the default theme");
assert.equal(Object.hasOwn(defaultTheme, "promoTitle"), false);
assert.equal(Object.hasOwn(defaultTheme, "promoSub"), false);
assert.equal(defaultTheme.id, "preset-arina-hashimoto", "default matches the fork's bundled preset identity");

await fs.access(path.join(linuxRoot, "assets", "blank.png"));

const loaded = await loadTheme();
assert.equal(loaded.theme.appearance, "none");
assert.equal(loaded.theme.ui, "wallpaper-only");

const checked = await run(process.execPath, [injector, "--check-payload"]);
const checkOutput = JSON.parse(checked.stdout);
assert.equal(checkOutput.pass, true);
assert.equal(checkOutput.themeId, "preset-arina-hashimoto");

// The fork default's fields must satisfy the staged Linux validator's exact-key
// contract (the package form renames the wallpaper to the registered name).
const packagedTheme = { ...defaultTheme, image: "background.png" };
await makeOfficialPackage(path.join(tempRoot, "official-default"), packagedTheme);
const validated = await validatePackage(path.join(tempRoot, "official-default"), "default");
assert.equal(validated.format, "official");

for (const [field, value, pattern] of [
  ["appearance", "moody", /theme\.json\.appearance is unsupported/],
  ["ui", "minimal", /theme\.json\.ui is unsupported/],
]) {
  const sourceDir = path.join(tempRoot, `official-bad-${field}`);
  await makeOfficialPackage(sourceDir, { ...packagedTheme, [field]: value });
  const stage = path.join(tempRoot, `stage-bad-${field}`);
  await fs.mkdir(stage, { recursive: true });
  await assert.rejects(
    run(process.execPath, [
      validator, "--source", sourceDir, "--stage", stage,
      "--platform", "linux", "--client-version", "1.9.2",
    ]),
    pattern,
  );
}

// The custom theme writer must carry the fork fields end to end.
const output = path.join(tempRoot, "writer-output");
await fs.mkdir(output, { recursive: true });
await fs.copyFile(path.join(linuxRoot, "assets", "blank.png"), path.join(output, "background.png"));
await run(process.execPath, [
  writer, "custom",
  "--output-dir", output,
  "--image", "background.png",
  "--appearance", "none",
  "--ui", "wallpaper-only",
]);
const written = JSON.parse(await fs.readFile(path.join(output, "theme.json"), "utf8"));
assert.equal(written.appearance, "none");
assert.equal(written.ui, "wallpaper-only");
const writtenLoad = await loadTheme(output);
assert.equal(writtenLoad.theme.appearance, "none");
assert.equal(writtenLoad.theme.ui, "wallpaper-only");

const defaultWriterDir = path.join(tempRoot, "writer-default");
await fs.mkdir(defaultWriterDir, { recursive: true });
await fs.copyFile(path.join(linuxRoot, "assets", "blank.png"), path.join(defaultWriterDir, "background.png"));
await run(process.execPath, [writer, "custom", "--output-dir", defaultWriterDir, "--image", "background.png"]);
const defaultWritten = JSON.parse(await fs.readFile(path.join(defaultWriterDir, "theme.json"), "utf8"));
assert.equal(defaultWritten.ui, "full", "Studio custom themes keep the classic full-skin default");
assert.equal(defaultWritten.appearance, "auto");

const invalidWriter = path.join(tempRoot, "writer-invalid");
await fs.mkdir(invalidWriter, { recursive: true });
await fs.copyFile(path.join(linuxRoot, "assets", "blank.png"), path.join(invalidWriter, "background.png"));
await assert.rejects(
  run(process.execPath, [writer, "custom", "--output-dir", invalidWriter, "--image", "background.png", "--ui", "minimal"]),
  /ui must be one of/,
);

await fs.rm(tempRoot, { recursive: true, force: true });
console.log("PASS: default theme is the fork default and passes the Linux validator contract.");
