import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// "none" (the fork's wallpaper-only default) must never pin Codex
// appearanceTheme and must undo a pin left behind by an earlier light/dark
// theme, matching the fork's macOS/Windows behavior. The backup identity is
// platform "linux", so a macOS backup can never be replayed onto Linux.
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "../scripts/theme-config.mjs");
const tempRoot = await fs.mkdtemp(path.join("/tmp", "codex-dream-skin-config-none-"));

function runThemeConfig(mode, config, backup, appearance = "auto") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, mode, config, backup, appearance], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `theme-config exited with ${code}`));
    });
  });
}

const config = path.join(tempRoot, "config.toml");
const backup = path.join(tempRoot, "theme-backup.json");
const original = `model = "gpt-5"

[desktop]
appearanceTheme = "system"
keepMe = true
`;

function syncAppearance(configPath, backupPath) {
  execFileSync("bash", ["-c", `
    source "$1/common-linux.sh"
    NODE="$2"; THEME_DIR="$3"; CONFIG_PATH="$4"; THEME_BACKUP_PATH="$5"
    sync_appearance_pin
  `, "_", path.dirname(script), process.execPath, tempRoot, configPath, backupPath],
  { env: { ...process.env, HOME: tempRoot, CODEX_HOME: tempRoot } });
}

try {
  await fs.writeFile(config, original);

  // A previous skin run pinned the user's appearance; that state is what the
  // backup on disk represents after install light.
  await runThemeConfig("install", config, backup, "light");
  const pinned = await fs.readFile(config, "utf8");
  assert.match(pinned, /appearanceTheme = "light"/);
  const saved = JSON.parse(await fs.readFile(backup, "utf8"));
  assert.equal(saved.platform, "linux", "Linux backups must be labeled linux, not darwin");
  assert.deepEqual(saved.values, {
    appearanceTheme: 'appearanceTheme = "system"',
    appearanceDarkCodeThemeId: null,
  });
  assert.equal(saved.pinnedAppearance, "light");

  // Installing a "none" theme must not write the config at all (the pinned
  // line from the earlier skin run is restored instead).
  await runThemeConfig("install", config, backup, "none");
  assert.equal(await fs.readFile(config, "utf8"), original);
  assert.equal(JSON.parse(await fs.readFile(backup, "utf8")).pinnedAppearance, null);

  // A fresh "none" install on a config without appearanceTheme must not add
  // one, and must still record a linux-labeled backup.
  const freshConfig = path.join(tempRoot, "fresh.toml");
  const freshBackup = path.join(tempRoot, "fresh-backup.json");
  const freshOriginal = `[desktop]\nkeepMe = true\n`;
  await fs.writeFile(freshConfig, freshOriginal);
  await runThemeConfig("install", freshConfig, freshBackup, "none");
  assert.equal(await fs.readFile(freshConfig, "utf8"), freshOriginal);
  const freshSaved = JSON.parse(await fs.readFile(freshBackup, "utf8"));
  assert.equal(freshSaved.platform, "linux");
  assert.equal(freshSaved.pinnedAppearance, null);

  // A user edit made after our pin must stay authoritative when the active
  // theme no longer pins a fixed appearance.
  const editedConfig = path.join(tempRoot, "edited.toml");
  const editedBackup = path.join(tempRoot, "edited-backup.json");
  await fs.writeFile(editedConfig, original);
  await runThemeConfig("install", editedConfig, editedBackup, "light");
  const userEdited = original.replace('appearanceTheme = "system"', 'appearanceTheme = "dark"');
  await fs.writeFile(editedConfig, userEdited);
  await fs.writeFile(path.join(tempRoot, "theme.json"), '{"ui":"wallpaper-only"}');
  syncAppearance(editedConfig, editedBackup);
  assert.equal(await fs.readFile(editedConfig, "utf8"), userEdited);
  assert.equal(JSON.parse(await fs.readFile(editedBackup, "utf8")).pinnedAppearance, null);
  await runThemeConfig("install", editedConfig, editedBackup, "none");
  assert.equal(await fs.readFile(editedConfig, "utf8"), userEdited);

  await runThemeConfig("restore", editedConfig, editedBackup);
  assert.equal(await fs.readFile(editedConfig, "utf8"), userEdited);

  const deleted = original.replace('appearanceTheme = "system"\n', "");
  await fs.writeFile(editedConfig, original);
  await runThemeConfig("install", editedConfig, editedBackup, "light");
  await fs.writeFile(editedConfig, deleted);
  await fs.writeFile(path.join(tempRoot, "theme.json"), '{"appearance":"light"}');
  syncAppearance(editedConfig, editedBackup);
  assert.equal(await fs.readFile(editedConfig, "utf8"), deleted);
  await fs.writeFile(path.join(tempRoot, "theme.json"), '{"appearance":"dark"}');
  syncAppearance(editedConfig, editedBackup);
  assert.match(await fs.readFile(editedConfig, "utf8"), /appearanceTheme = "dark"/);
  await fs.writeFile(path.join(tempRoot, "theme.json"), '{"ui":"wallpaper-only"}');
  syncAppearance(editedConfig, editedBackup);
  assert.equal(await fs.readFile(editedConfig, "utf8"), deleted);
  await fs.writeFile(path.join(tempRoot, "theme.json"), '{"appearance":"auto"}');
  syncAppearance(editedConfig, editedBackup);
  assert.equal(await fs.readFile(editedConfig, "utf8"), `${deleted}appearanceTheme = "system"\n`);

  // Even a formatting change to our pinned line means the user touched it;
  // the release path must leave the edited line intact.
  const spacingConfig = path.join(tempRoot, "spacing.toml");
  const spacingBackup = path.join(tempRoot, "spacing-backup.json");
  await fs.writeFile(spacingConfig, original);
  await runThemeConfig("install", spacingConfig, spacingBackup, "dark");
  const userSpaced = original.replace('appearanceTheme = "system"', 'appearanceTheme="dark"');
  await fs.writeFile(spacingConfig, userSpaced);
  await runThemeConfig("install", spacingConfig, spacingBackup, "none");
  assert.equal(await fs.readFile(spacingConfig, "utf8"), userSpaced);

  // A pre-owner-marker backup cannot prove who wrote a fixed value, so none
  // must fail closed and leave the current config alone.
  const legacyConfig = path.join(tempRoot, "legacy.toml");
  const legacyBackup = path.join(tempRoot, "legacy-backup.json");
  const legacyCurrent = '[desktop]\nappearanceTheme = "light"\nkeepMe = true\n';
  await fs.writeFile(legacyConfig, legacyCurrent);
  await fs.writeFile(legacyBackup, JSON.stringify({
    schemaVersion: 1,
    platform: "linux",
    createdAt: new Date().toISOString(),
    configPath: legacyConfig,
    values: { appearanceTheme: 'appearanceTheme = "system"', appearanceDarkCodeThemeId: null },
  }));
  await runThemeConfig("install", legacyConfig, legacyBackup, "none");
  assert.equal(await fs.readFile(legacyConfig, "utf8"), legacyCurrent);

  // Backup owner metadata is schema-validated before any config write.
  const badPinBackup = path.join(tempRoot, "bad-pin-backup.json");
  await fs.writeFile(badPinBackup, JSON.stringify({
    ...saved,
    platform: "linux",
    configPath: legacyConfig,
    pinnedAppearance: "sepia",
  }));
  await assert.rejects(runThemeConfig("install", legacyConfig, badPinBackup, "none"),
    /invalid pinned appearance/);
  assert.equal(await fs.readFile(legacyConfig, "utf8"), legacyCurrent);

  // A macOS backup must be rejected on Linux; restore must round-trip the
  // user's own lines.
  const darwinBackup = path.join(tempRoot, "darwin-backup.json");
  await fs.writeFile(darwinBackup, JSON.stringify({
    schemaVersion: 1,
    platform: "darwin",
    createdAt: new Date().toISOString(),
    configPath: config,
    values: { appearanceTheme: 'appearanceTheme = "dark"', appearanceDarkCodeThemeId: null },
  }));
  await assert.rejects(runThemeConfig("restore", config, darwinBackup), /backup identity or schema/);

  await runThemeConfig("restore", config, backup);
  assert.equal(await fs.readFile(config, "utf8"), original);
  await assert.rejects(fs.access(backup), { code: "ENOENT" });

  await assert.rejects(runThemeConfig("install", freshConfig, freshBackup, "sepia"),
    /expected auto, light, dark, or none/);

  console.log("PASS: none never pins config.toml, clears stale pins, and backups are linux-labeled.");
} finally {
  await fs.rm(tempRoot, { recursive: true, force: true });
}
