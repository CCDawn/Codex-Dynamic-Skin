import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import {
  parseWallpaperOpacityPercent,
  readWallpaperOpacityPreference,
  saveWallpaperOpacityPreference,
} from "../scripts/wallpaper-opacity.mjs";
import vm from "node:vm";
import { applyWallpaperOpacity, loadPayload, loadTheme, watchPayloadSources } from "../scripts/injector.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const linuxRoot = path.resolve(here, "..");
const injectorUrl = pathToFileURL(path.join(linuxRoot, "scripts", "injector.mjs")).href;
const opacityModule = path.join(linuxRoot, "scripts", "wallpaper-opacity.mjs");
const dreamskinEntry = path.join(linuxRoot, "scripts", "dreamskin.sh");
const imageFixture = path.join(linuxRoot, "assets", "portal-hero.png");

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-wallpaper-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

async function writeTheme(dir, id, extra = {}) {
  await fs.mkdir(dir, { recursive: true });
  if (!await fs.stat(path.join(dir, "background.png")).catch(() => null)) {
    await fs.copyFile(imageFixture, path.join(dir, "background.png"));
  }
  await fs.writeFile(path.join(dir, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id,
    name: "Wallpaper Opacity",
    image: "background.png",
    ...extra,
  }, null, 2) + "\n");
  return dir;
}

async function readPreferences(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

function runDreamskin(args, env) {
  return spawnSync("/bin/bash", [
    "-c",
    'source "$1" --self-test-source; shift; key="$(resolve_command "$1")"; shift; dispatch "$key" "$@"',
    "--",
    dreamskinEntry,
    ...args,
  ], { env, encoding: "utf8" });
}

function freshRead(themeDir, preferencesPath) {
  const source = 'const { loadTheme } = await import(process.env.INJECTOR_URL);'
    + ' const r = await loadTheme(process.env.THEME_DIR, { preferencesPath: process.env.PREFERENCES_PATH, warn: () => {} });'
    + ' process.stdout.write(JSON.stringify({ opacity: r.theme.media.opacity, transparency: r.theme.userTransparency ?? null }));';
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", source], {
    env: {
      ...process.env,
      INJECTOR_URL: injectorUrl,
      THEME_DIR: themeDir,
      PREFERENCES_PATH: preferencesPath,
    },
    encoding: "utf8",
  });
  return JSON.parse(output);
}

test("loadTheme applies authored/local opacity and strips video stream fields", async (t) => {
  for (const [input, expected] of [[0, 0], [40, 0.4], [100, 1]]) {
    assert.equal(parseWallpaperOpacityPercent(input), expected);
  }
  for (const input of [-1, 101, "40%", "NaN", null, {}, []]) {
    assert.throws(() => parseWallpaperOpacityPercent(input));
  }

  const root = await fixture(t);
  const preferencesPath = path.join(root, "data", "CodexDreamSkin", "theme-preferences.json");
  const themeDir = await writeTheme(path.join(root, "theme-a"), "wallpaper-a", {
    media: {
      type: "video",
      opacity: 0.4,
      streamUrl: "https://evil-stream-marker.invalid/x",
      scene: "scene-marker",
    },
  });
  const loaded = await loadTheme(themeDir, { preferencesPath, warn: () => {} });
  assert.deepEqual(loaded.theme.media, { type: "image", opacity: 0.4 });
  const payload = await loadPayload(themeDir, null, { preferencesPath, warn: () => {} });
  assert.equal(payload.payload.includes("evil-stream-marker.invalid"), false);
  assert.equal(payload.payload.includes("scene-marker"), false);

  await writeTheme(themeDir, "wallpaper-a");
  const defaulted = await loadTheme(themeDir, { preferencesPath, warn: () => {} });
  assert.equal(defaulted.theme.media.opacity, 1);

  for (const [authored, expected] of [[0, 0], [0.4, 0.4], [1, 1]]) {
    await writeTheme(themeDir, "wallpaper-a", { media: { type: "image", opacity: authored } });
    const result = await loadTheme(themeDir, { preferencesPath, warn: () => {} });
    assert.equal(result.theme.media.opacity, expected);
  }
  await writeTheme(themeDir, "wallpaper-a", { media: { type: "image", opacity: 1.1 } });
  await assert.rejects(loadTheme(themeDir, { preferencesPath, warn: () => {} }), /invalid media\.opacity/);
  await writeTheme(themeDir, "wallpaper-a", { media: { type: "image", opacity: 0.4 } });

  await fs.mkdir(path.dirname(preferencesPath), { recursive: true });
  const writePreferences = (document) => fs.writeFile(preferencesPath, JSON.stringify(document));
  await writePreferences({
    schemaVersion: 1,
    themes: { "wallpaper-a": { transparency: 35 } },
    wallpaperOpacity: { "wallpaper-a": 0.2 },
  });
  const both = await loadTheme(themeDir, { preferencesPath, warn: () => {} });
  assert.equal(both.theme.userTransparency, 35);
  assert.equal(both.theme.media.opacity, 0.2);
  const first = await loadPayload(themeDir, null, { preferencesPath, warn: () => {} });
  await writePreferences({
    schemaVersion: 1,
    themes: { "wallpaper-a": { transparency: 35 } },
    wallpaperOpacity: { "wallpaper-a": 0.8 },
  });
  const second = await loadPayload(themeDir, null, { preferencesPath, warn: () => {} });
  assert.notEqual(first.revision, second.revision);
  assert.equal(second.theme.media.opacity, 0.8);
  assert.equal(first.opacityBase, second.opacityBase);
  assert.notEqual(payload.opacityBase, second.opacityBase, "panel changes require a full refresh");
  const state = { revision: first.revision, setWallpaperReveal: value => (state.value = value) };
  const session = { evaluate: code => vm.runInNewContext(code, {
    window: { __CODEX_DREAM_SKIN_STATE__: state },
  }) };
  assert.equal(await applyWallpaperOpacity(session, first.revision, second), true);
  assert.equal(state.value, 0.8);
  assert.equal(state.revision, second.revision);
  assert.equal(await applyWallpaperOpacity(session, first.revision, first), false);
  assert.equal(state.value, 0.8, "a stale change must not replace the new value");

  const warnings = [];
  for (const invalid of [-0.1, 1.1, "0.4", null, true]) {
    await writePreferences({ schemaVersion: 1, themes: {}, wallpaperOpacity: { "wallpaper-a": invalid } });
    assert.equal(await readWallpaperOpacityPreference("wallpaper-a", {
      preferencesPath,
      warn: (message) => warnings.push(message),
    }), undefined);
  }
  assert.ok(warnings.length > 0);
  const fallback = await loadTheme(themeDir, { preferencesPath, warn: () => {} });
  assert.equal(fallback.theme.media.opacity, 0.4);
});

test("preference writes are private and preserve panel settings while rejecting unsafe files", async (t) => {
  const root = await fixture(t);
  const preferencesPath = path.join(root, "data", "CodexDreamSkin", "theme-preferences.json");
  await fs.mkdir(path.dirname(preferencesPath), { recursive: true });
  const themes = { "wallpaper-a": { transparency: 25 }, other: { transparency: 70 } };
  await fs.writeFile(preferencesPath, JSON.stringify({ schemaVersion: 1, themes, note: { keep: true } }));

  for (const [opacity, expected] of [[0, 0], [0.4, 0.4], [1, 1]]) {
    await saveWallpaperOpacityPreference("wallpaper-a", opacity, { preferencesPath });
    const document = await readPreferences(preferencesPath);
    assert.equal(document.wallpaperOpacity["wallpaper-a"], expected);
    assert.deepEqual(document.themes, themes);
    assert.deepEqual(document.note, { keep: true });
  }
  assert.equal((await fs.stat(preferencesPath)).mode & 0o777, 0o600);
  await saveWallpaperOpacityPreference("wallpaper-a", null, { preferencesPath });
  assert.equal(Object.hasOwn((await readPreferences(preferencesPath)).wallpaperOpacity, "wallpaper-a"), false);
  await saveWallpaperOpacityPreference("__proto__", 0.25, { preferencesPath });
  assert.equal(await readWallpaperOpacityPreference("__proto__", { preferencesPath, warn: () => {} }), 0.25);

  const beforeInvalid = await fs.readFile(preferencesPath, "utf8");
  await assert.rejects(saveWallpaperOpacityPreference("wallpaper-a", 1.1, { preferencesPath }));
  assert.equal(await fs.readFile(preferencesPath, "utf8"), beforeInvalid);

  const external = path.join(root, "external.json");
  await fs.writeFile(external, JSON.stringify({ schemaVersion: 1, themes }));
  const linked = path.join(root, "linked.json");
  await fs.symlink(external, linked);
  assert.equal(await readWallpaperOpacityPreference("wallpaper-a", { preferencesPath: linked, warn: () => {} }), undefined);
  await assert.rejects(saveWallpaperOpacityPreference("wallpaper-a", 0.2, { preferencesPath: linked }), /Refusing/);
  const hard = path.join(root, "hard.json");
  await fs.link(external, hard);
  await assert.rejects(saveWallpaperOpacityPreference("wallpaper-a", 0.2, { preferencesPath: hard }), /Refusing/);
});

test("wallpaper CLI persists per-theme opacity across restarts and switches and rejects argument injection", async (t) => {
  const root = await fixture(t);
  const home = path.join(root, "home");
  await fs.mkdir(home, { recursive: true });
  const env = {
    ...process.env,
    HOME: home,
    XDG_STATE_HOME: path.join(root, "state"),
    XDG_DATA_HOME: path.join(root, "data"),
    XDG_CONFIG_HOME: path.join(root, "config"),
  };
  const stateRoot = path.join(root, "state", "codex-dream-skin");
  const preferencesPath = path.join(root, "data", "CodexDreamSkin", "theme-preferences.json");
  const themeA = await writeTheme(path.join(root, "theme-a"), "  wallpaper-a  ", {
    media: { type: "image", opacity: 0.4 },
  });
  const themeB = await writeTheme(path.join(root, "theme-b"), "wallpaper-b", {
    media: { type: "image", opacity: 0.8 },
  });
  const activate = async (themeDir) => {
    await fs.rm(path.join(stateRoot, "theme"), { recursive: true, force: true });
    await fs.mkdir(stateRoot, { recursive: true });
    await fs.cp(themeDir, path.join(stateRoot, "theme"), { recursive: true });
  };
  await activate(themeA);

  let result = runDreamskin(["wallpaper", "status"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /40%/);
  assert.match(result.stdout, /跟随主题默认/);
  await assert.rejects(fs.access(preferencesPath));

  const panelThemes = { "wallpaper-a": { transparency: 25 }, "wallpaper-b": { transparency: 70 } };
  await fs.mkdir(path.dirname(preferencesPath), { recursive: true });
  await fs.writeFile(preferencesPath, JSON.stringify({
    schemaVersion: 1,
    themes: panelThemes,
    note: { keep: true },
  }));

  for (const [percent, expected] of [["0", 0], ["40", 0.4], ["100", 1]]) {
    result = runDreamskin(["wallpaper", "set", percent], env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(freshRead(themeA, preferencesPath), { opacity: expected, transparency: 25 });
    const document = await readPreferences(preferencesPath);
    assert.equal(document.wallpaperOpacity["wallpaper-a"], expected);
    assert.deepEqual(document.themes, panelThemes);
    assert.deepEqual(document.note, { keep: true });
    const status = runDreamskin(["wallpaper", "status"], env);
    assert.equal(status.status, 0, status.stderr);
    assert.ok(status.stdout.includes(percent + "%"));
    assert.match(status.stdout, /已自定义/);
  }

  result = runDreamskin(["wallpaper", "reset"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(freshRead(themeA, preferencesPath), { opacity: 0.4, transparency: 25 });
  const afterReset = await readPreferences(preferencesPath);
  assert.equal(Object.hasOwn(afterReset.wallpaperOpacity, "wallpaper-a"), false);
  assert.deepEqual(afterReset.themes, panelThemes);

  await activate(themeB);
  assert.equal(runDreamskin(["wallpaper", "set", "100"], env).status, 0);
  await activate(themeA);
  assert.equal(runDreamskin(["wallpaper", "set", "40"], env).status, 0);
  await activate(themeB);
  assert.deepEqual(freshRead(themeB, preferencesPath), { opacity: 1, transparency: 70 });
  await activate(themeA);
  assert.deepEqual(freshRead(themeA, preferencesPath), { opacity: 0.4, transparency: 25 });
  const switched = runDreamskin(["wallpaper", "status"], env);
  assert.match(switched.stdout, /40%/);
  assert.match(switched.stdout, /已自定义/);

  const beforeInvalid = await fs.readFile(preferencesPath, "utf8");
  const evil = path.join(root, "evil.json");
  for (const args of [
    ["set", "-1"], ["set", "101"], ["set", "nan"], ["set", "40", "extra"],
    ["status", "extra"], ["reset", "extra"], ["unknown"],
    ["--preferences", evil, "set", "40"],
  ]) {
    const invalid = runDreamskin(["wallpaper", ...args], env);
    assert.notEqual(invalid.status, 0, args.join(" "));
  }
  assert.equal(await fs.readFile(preferencesPath, "utf8"), beforeInvalid);

  const otherState = path.join(root, "other-state");
  for (const args of [
    ["--state-root", stateRoot, "set", "55", "--state-root", otherState],
    ["--state-root", stateRoot, "set", "55", "--preferences", evil],
    ["--state-root", stateRoot, "--state-root", otherState, "status"],
  ]) {
    const invalid = spawnSync(process.execPath, [opacityModule, ...args], { env, encoding: "utf8" });
    assert.notEqual(invalid.status, 0, args.join(" "));
  }
  assert.equal(await fs.readFile(preferencesPath, "utf8"), beforeInvalid);
  await assert.rejects(fs.access(evil));

  const menu = spawnSync("/bin/bash", [
    "-c", 'source "$1" --self-test-source; menu_loop', "--", dreamskinEntry,
  ], { env, input: "W\n45\n0\n", encoding: "utf8" });
  assert.equal(menu.status, 0, menu.stderr);
  assert.match(menu.stdout, /45%/);
  assert.equal((await readPreferences(preferencesPath)).wallpaperOpacity["wallpaper-a"], 0.45);
});

test("watcher creates a missing preferences directory and observes the first atomic write", async (t) => {
  const root = await fixture(t);
  const themeDir = await writeTheme(path.join(root, "theme-a"), "wallpaper-a", {
    media: { type: "image", opacity: 0.4 },
  });
  const dataHome = path.join(root, "missing", "xdg-data");
  const preferencesDir = path.join(dataHome, "CodexDreamSkin");
  const preferencesPath = path.join(preferencesDir, "theme-preferences.json");
  await assert.rejects(fs.access(preferencesDir));

  let resolveChange;
  const changed = new Promise((resolve) => { resolveChange = resolve; });
  const previousDataHome = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = dataHome;
  const close = watchPayloadSources(themeDir, resolveChange, null);
  try {
    await fs.access(preferencesDir);
    await fs.writeFile(path.join(preferencesDir, "unrelated.json"), "{}");
    const unrelated = await Promise.race([
      changed.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 80)),
    ]);
    assert.equal(unrelated, false);
    await saveWallpaperOpacityPreference("wallpaper-a", 0.25, { preferencesPath });
    const result = await Promise.race([
      changed,
      new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 2000)),
    ]);
    assert.equal(result.timeout, undefined);
    assert.equal(result.staticChanged, false);
    assert.equal(result.animationChanged, false);
    const after = await loadTheme(themeDir, { preferencesPath, warn: () => {} });
    assert.equal(after.theme.media.opacity, 0.25);
  } finally {
    close();
    if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousDataHome;
  }
});
