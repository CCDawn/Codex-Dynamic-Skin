import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

import { saveAnimationSettings } from "../scripts/animation-settings.mjs";
import {
  DEFAULT_PERFORMANCE_MODE,
  PERFORMANCE_MODE_FILENAME,
  savePerformanceMode,
} from "../scripts/performance-mode.mjs";
import {
  loadPayload,
  loadTheme,
  verifyPerformanceRefresh,
  watchPayloadSources,
} from "../scripts/injector.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const linuxRoot = path.resolve(here, "..");
const imageFixture = path.join(linuxRoot, "assets", "portal-hero.png");

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-performance-injector-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

async function writeTheme(dir, id, extra = {}) {
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(imageFixture, path.join(dir, "background.png"));
  await fs.writeFile(path.join(dir, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id,
    name: "Performance Mode",
    image: "background.png",
    ...extra,
  }, null, 2) + "\n");
  return dir;
}

test("loadTheme and loadPayload apply local performance modes without touching animation power low", async (t) => {
  const root = await fixture(t);
  const themeDir = await writeTheme(path.join(root, "theme"), "perf-theme", {
    performanceMode: "saver",
  });
  const preferencesPath = path.join(root, "data", "CodexDreamSkin", "theme-preferences.json");
  await fs.mkdir(path.dirname(preferencesPath), { recursive: true });
  const preferences = {
    schemaVersion: 1,
    themes: { "perf-theme": { transparency: 35 } },
    wallpaperOpacity: { "perf-theme": 0.2 },
  };
  await fs.writeFile(preferencesPath, JSON.stringify(preferences, null, 2));
  const preferencesBefore = await fs.readFile(preferencesPath, "utf8");

  const animationRoot = path.join(root, "state");
  const animationSettings = { schemaVersion: 1, enabled: true, preset: "starfield", power: "low" };
  await saveAnimationSettings(animationRoot, animationSettings);
  const animationPath = path.join(animationRoot, "animation.json");
  const animationBefore = await fs.readFile(animationPath, "utf8");
  const options = { preferencesPath, warn: () => {} };

  const defaulted = await loadTheme(themeDir, options);
  assert.equal(defaulted.theme.performanceMode, DEFAULT_PERFORMANCE_MODE,
    "theme metadata must never override the local performance mode");
  assert.equal(defaulted.theme.userTransparency, 35);
  assert.equal(defaulted.theme.media.opacity, 0.2);
  const defaultPayload = await loadPayload(themeDir, animationPath, options);
  assert.equal(defaultPayload.theme.performanceMode, "smooth");
  assert.deepEqual(defaultPayload.theme.animation, animationSettings);
  assert.ok(defaultPayload.payload.includes('"performanceMode":"smooth"'));

  const revisions = new Map([["smooth", defaultPayload.revision]]);
  for (const mode of ["balanced", "saver", "smooth"]) {
    await savePerformanceMode(mode, { preferencesPath });
    const loaded = await loadTheme(themeDir, options);
    assert.equal(loaded.theme.performanceMode, mode);
    assert.equal(loaded.theme.userTransparency, 35);
    assert.equal(loaded.theme.media.opacity, 0.2);
    const payload = await loadPayload(themeDir, animationPath, options);
    assert.equal(payload.theme.performanceMode, mode);
    assert.deepEqual(payload.theme.animation, animationSettings);
    assert.ok(payload.payload.includes(`"performanceMode":"${mode}"`));
    assert.equal(payload.payload.includes('"power":"low"'), true);
    assert.equal(await fs.readFile(animationPath, "utf8"), animationBefore);
    assert.equal(await fs.readFile(preferencesPath, "utf8"), preferencesBefore);
    revisions.set(mode, payload.revision);
  }
  assert.notEqual(revisions.get("smooth"), revisions.get("balanced"));
  assert.notEqual(revisions.get("balanced"), revisions.get("saver"));
  assert.notEqual(revisions.get("smooth"), revisions.get("saver"));

  const performancePath = path.join(path.dirname(preferencesPath), PERFORMANCE_MODE_FILENAME);
  const marker = "DO_NOT_LEAK_INTO_PAYLOAD";
  await fs.writeFile(performancePath, `{broken ${marker}`);
  const fallback = await loadPayload(themeDir, animationPath, options);
  assert.equal(fallback.theme.performanceMode, "smooth");
  assert.deepEqual(fallback.theme.animation, animationSettings);
  assert.equal(fallback.revision, defaultPayload.revision);
  assert.equal(fallback.payload.includes(marker), false);

  await savePerformanceMode("saver", { preferencesPath });
  await fs.writeFile(preferencesPath, `{broken ${marker}`);
  const independent = await loadPayload(themeDir, animationPath, options);
  assert.equal(independent.theme.performanceMode, "saver",
    "damaged theme preferences must not hide a valid performance mode");
  assert.deepEqual(independent.theme.animation, animationSettings);
  assert.equal(independent.payload.includes(marker), false);
});

test("watcher observes the first atomic performance-mode write and separates it from other preferences", async (t) => {
  const root = await fixture(t);
  const themeDir = await writeTheme(path.join(root, "theme"), "perf-theme");
  const dataHome = path.join(root, "missing", "xdg-data");
  const preferencesDir = path.join(dataHome, "CodexDreamSkin");
  const preferencesPath = path.join(preferencesDir, "theme-preferences.json");
  const performancePath = path.join(preferencesDir, PERFORMANCE_MODE_FILENAME);
  const before = await loadPayload(themeDir, null, { preferencesPath, warn: () => {} });
  assert.equal(before.theme.performanceMode, "smooth");

  const previousDataHome = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = dataHome;
  const events = [];
  const waitForEvent = async (predicate = () => true, timeoutMs = 2000) => {
    const started = Date.now();
    while (true) {
      const index = events.findIndex(predicate);
      if (index >= 0) return events.splice(index, 1)[0];
      if (Date.now() - started > timeoutMs) return { timeout: true };
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  let close;
  try {
    close = watchPayloadSources(themeDir, (event) => { events.push(event); }, null);
    await fs.access(preferencesDir);
    await fs.writeFile(path.join(preferencesDir, "unrelated.json"), "{}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(events.length, 0, "unrelated files in the preferences directory must be ignored");

    await savePerformanceMode("saver", { preferencesPath });
    const performanceEvent = await waitForEvent((event) => event.performanceChanged);
    assert.equal(performanceEvent.timeout, undefined, "the first performance-mode write must be observed");
    assert.equal(performanceEvent.staticChanged, false);
    assert.equal(performanceEvent.animationChanged, false);
    assert.equal(performanceEvent.performanceChanged, true);
    await new Promise((resolve) => setTimeout(resolve, 60));
    events.length = 0;
    const after = await loadPayload(themeDir, null, { preferencesPath, warn: () => {} });
    assert.equal(after.theme.performanceMode, "saver");
    assert.notEqual(after.revision, before.revision);
    assert.equal(await fs.readdir(preferencesDir).then((names) => names.includes(PERFORMANCE_MODE_FILENAME)), true);

    await fs.writeFile(preferencesPath, JSON.stringify({ schemaVersion: 1, themes: {} }));
    const preferenceEvent = await waitForEvent();
    assert.equal(preferenceEvent.timeout, undefined);
    assert.equal(preferenceEvent.performanceChanged, false);
    assert.equal(preferenceEvent.staticChanged, false);
    assert.equal(preferenceEvent.animationChanged, false);
    await new Promise((resolve) => setTimeout(resolve, 60));
    events.length = 0;

    await savePerformanceMode("smooth", { preferencesPath });
    const smoothEvent = await waitForEvent((event) => event.performanceChanged);
    assert.equal(smoothEvent.timeout, undefined);
    assert.equal(smoothEvent.performanceChanged, true);
    assert.equal((await loadPayload(themeDir, null, { preferencesPath, warn: () => {} })).theme.performanceMode, "smooth");
    assert.equal(await fs.readFile(performancePath, "utf8").then((text) => JSON.parse(text).mode), "smooth");
  } finally {
    close?.();
    if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousDataHome;
  }
});

test("performance refresh verification requires the installed renderer to reflect the selected mode", async () => {
  const attrs = { "data-dream-skin": "active", "data-dream-performance": "saver" };
  const context = {
    document: { documentElement: { getAttribute: (name) => attrs[name] } },
    window: {
      __CODEX_DREAM_SKIN_STATE__: {
        revision: "rev-saver",
        config: { performanceMode: "saver" },
      },
    },
  };
  const session = { evaluate: (expression) => vm.runInNewContext(expression, context) };
  assert.equal(await verifyPerformanceRefresh(session, "rev-saver", "saver"), true);
  assert.equal(await verifyPerformanceRefresh(session, "rev-old", "saver"), false);
  assert.equal(await verifyPerformanceRefresh(session, "rev-saver", "balanced"), false);
  attrs["data-dream-performance"] = "smooth";
  assert.equal(await verifyPerformanceRefresh(session, "rev-saver", "saver"), false);
  attrs["data-dream-performance"] = "saver";
  context.window.__CODEX_DREAM_SKIN_DISABLED__ = true;
  assert.equal(await verifyPerformanceRefresh(session, "rev-saver", "saver"), false);
});
