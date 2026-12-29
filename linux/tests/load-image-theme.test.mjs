import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-local-image-"));
const state = path.join(sandbox, "state", "codex-dream-skin");
const active = path.join(state, "theme");
const themes = path.join(state, "themes");
const previous = path.join(themes, "old");
const fixture = (id) => path.join(root, "presets", id, "background.jpg");
const input = fixture("preset-gothic-void-crusade");
const env = {
  ...process.env,
  HOME: sandbox,
  CODEX_HOME: path.join(sandbox, "codex"),
  XDG_STATE_HOME: path.join(sandbox, "state"),
  XDG_DATA_HOME: path.join(sandbox, "data"),
  XDG_CONFIG_HOME: path.join(sandbox, "config"),
  NODE: process.execPath,
  DBUS_SESSION_BUS_ADDRESS: "disabled:",
  DISPLAY: "",
  WAYLAND_DISPLAY: "",
};

function run(executable, script, ...args) {
  const result = spawnSync(executable, [path.join(root, "scripts", script), ...args], {
    env,
    encoding: "utf8",
  });
  assert.ifError(result.error);
  return result;
}

function checked(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function payload() {
  return JSON.parse(checked(run(process.execPath, "injector.mjs", "--check-payload", "--theme-dir", active)));
}

try {
  await fs.mkdir(previous, { recursive: true });
  await fs.copyFile(fixture("preset-arina-hashimoto"), path.join(previous, "background.jpg"));
  await fs.writeFile(path.join(previous, "theme.json"), JSON.stringify({
    schemaVersion: 1, id: "old", name: "Old", image: "background.jpg", appearance: "light",
  }));
  const css = '[data-ds-part="root"] { color: var(--ds-theme-color-text); }\n';
  await fs.writeFile(path.join(previous, "theme.css"), css);
  const switchTheme = (id) => run("/bin/bash", "switch-theme-linux.sh", "--id", id, "--no-apply");
  const loadImage = (...args) => run("/bin/bash", "load-image-theme-linux.sh", "--file", input, "--no-apply", ...args);
  checked(switchTheme("old"));
  assert.equal(payload().safeCssStatus, "validated");

  const config = path.join(active, "theme.json");
  const image = path.join(active, "background.jpg");
  const oldConfig = await fs.readFile(config);
  const oldImage = await fs.readFile(image);
  assert.notEqual(loadImage("--focus-x", "2").status, 0);
  assert.deepEqual(await fs.readFile(config), oldConfig);
  assert.deepEqual(await fs.readFile(image), oldImage);
  assert.equal(await fs.readFile(path.join(active, "theme.css"), "utf8"), css);
  assert.deepEqual(await fs.readdir(themes), ["old"]);

  const blockedCss = path.join(active, "theme.css");
  await fs.unlink(blockedCss);
  await fs.mkdir(blockedCss);
  assert.notEqual(loadImage().status, 0);
  assert.deepEqual(await fs.readFile(config), oldConfig);
  assert.deepEqual(await fs.readFile(image), oldImage);
  assert.deepEqual(await fs.readdir(themes), ["old"]);
  await fs.rmdir(blockedCss);
  await fs.writeFile(blockedCss, css);

  checked(loadImage());
  const direct = payload();
  assert.equal(direct.safeCssStatus, "none");
  assert.equal(JSON.parse(await fs.readFile(config, "utf8")).appearance, "none");
  const newImage = await fs.readFile(image);
  assert.deepEqual(newImage, await fs.readFile(input));
  assert.deepEqual(await fs.readFile(path.join(state, "images", path.basename(input))), newImage);
  const saved = (await fs.readdir(themes)).find((entry) => entry.startsWith("img-"));
  assert.ok(saved);
  assert.deepEqual((await fs.readdir(path.join(themes, saved))).sort(), ["background.jpg", "theme.json"]);
  checked(switchTheme(saved));
  const reselected = payload();
  assert.equal(reselected.safeCssStatus, direct.safeCssStatus);
  assert.equal(reselected.themeId, direct.themeId);
  assert.deepEqual(await fs.readFile(image), newImage);
  assert.equal(await fs.readFile(path.join(previous, "theme.css"), "utf8"), css);
  console.log("PASS: regular image loading validates before commit, preserves failures, and matches saved-theme reapply.");
} finally {
  await fs.rm(sandbox, { recursive: true, force: true });
}
