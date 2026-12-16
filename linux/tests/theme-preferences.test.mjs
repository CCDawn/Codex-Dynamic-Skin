import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadTheme } from "../scripts/injector.mjs";

// The Linux injector must load and apply local manager preferences exactly like
// the macOS one: per-theme transparency from the platform state root (XDG data
// directories on Linux, never ~/.codex), plus the fork's wallpaper framing.
const here = path.dirname(fileURLToPath(import.meta.url));

function assertLinuxPreferencesPath(env, home, expected) {
  // Imported from the staged copy so this test also locks the asset in sync.
  return import("../assets/theme-preferences.mjs").then(({ themePreferencesPath }) => {
    assert.equal(themePreferencesPath("linux", env, home), path.join(expected, "theme-preferences.json"));
  });
}

async function makeThemeDir(tempRoot) {
  const themeDir = path.join(tempRoot, "theme");
  await fs.mkdir(themeDir, { recursive: true });
  await fs.copyFile(
    path.join(here, "../assets/portal-hero.png"),
    path.join(themeDir, "background.png"),
  );
  await fs.writeFile(path.join(themeDir, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "prefs-contract",
    name: "Preferences Contract",
    image: "background.png",
  }));
  return themeDir;
}

try {
  await assertLinuxPreferencesPath(
    { XDG_DATA_HOME: "/xdg-data" },
    "/test",
    path.join("/xdg-data", "CodexDreamSkin"),
  );
  await assertLinuxPreferencesPath(
    {},
    "/test",
    path.join("/test", ".local", "share", "CodexDreamSkin"),
  );
  await assertLinuxPreferencesPath(
    {},
    "/home/u",
    path.join("/home/u", ".local", "share", "CodexDreamSkin"),
  );

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dream-skin-linux-prefs-"));
  const preferencesPath = path.join(tempRoot, "theme-preferences.json");
  const warnings = [];
  const options = { preferencesPath, warn: (message) => warnings.push(message) };
  const write = (themes) => fs.writeFile(preferencesPath, JSON.stringify({ schemaVersion: 1, themes }));
  const themeDir = await makeThemeDir(tempRoot);
  try {
    // Missing or invalid preference files must never block the loader.
    const absent = await loadTheme(themeDir, options);
    assert.equal(Object.hasOwn(absent.theme, "userTransparency"), false);
    assert.equal(absent.theme.appearance, "none", "loader default is wallpaper-only/none like macOS");
    assert.equal(absent.theme.ui, "wallpaper-only");

    for (const transparency of [0, 40, 100]) {
      await write({ "prefs-contract": { transparency } });
      const loaded = await loadTheme(themeDir, options);
      assert.equal(loaded.theme.userTransparency, transparency);
    }
    for (const invalid of [-1, 101, "40", null]) {
      await write({ "prefs-contract": { transparency: invalid } });
      const loaded = await loadTheme(themeDir, options);
      assert.equal(Object.hasOwn(loaded.theme, "userTransparency"), false);
    }
    assert.ok(warnings.length > 0, "invalid preferences must warn exactly like macOS");

    // Other themes in the same file must not leak into this theme.
    await write({ other: { transparency: 75 } });
    const untouched = await loadTheme(themeDir, options);
    assert.equal(Object.hasOwn(untouched.theme, "userTransparency"), false);

    // Fork wallpaper framing fields ride through loadTheme unchanged.
    const configPath = path.join(themeDir, "theme.json");
    const base = JSON.parse(await fs.readFile(configPath, "utf8"));
    await fs.writeFile(configPath, JSON.stringify({
      ...base,
      appearance: "none",
      ui: "full",
      wallpaperFraming: { mode: "cover", zoom: 2, x: 0.25, y: 0 },
    }));
    const framed = await loadTheme(themeDir, options);
    assert.deepEqual(framed.theme.wallpaperFraming, { mode: "cover", zoom: 2, x: 0.25, y: 0 });
    assert.equal(framed.theme.ui, "full");
    assert.equal(framed.theme.appearance, "none");

    await fs.writeFile(configPath, JSON.stringify({
      ...base,
      wallpaperFraming: { mode: "contain", zoom: 3, x: 0, y: 1 },
    }));
    const contained = await loadTheme(themeDir, options);
    assert.deepEqual(contained.theme.wallpaperFraming, { mode: "contain", zoom: 1, x: 0.5, y: 0.5 });

    await fs.writeFile(configPath, JSON.stringify({
      ...base,
      wallpaperFraming: { mode: "cover", zoom: 4, x: 0.5, y: 0.5 },
    }));
    await assert.rejects(loadTheme(themeDir, options), /wallpaperFraming/);

    // Explicit appearance values outside the fork enum are rejected.
    await fs.writeFile(configPath, JSON.stringify({ ...base, appearance: "sepia" }));
    await assert.rejects(loadTheme(themeDir, options), /invalid appearance field/);

    console.log("PASS: linux injector honors XDG theme preferences and fork framing fields.");
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
