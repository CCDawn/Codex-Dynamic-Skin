import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "../scripts/theme-config.mjs");
const tempRoot = await fs.mkdtemp(path.join("/tmp", "codex-dream-skin-config-"));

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

const commonSource = await fs.readFile(
  path.resolve(here, "../scripts/common-macos.sh"),
  "utf8",
);
const syncStart = commonSource.indexOf("active_theme_appearance() {");
const syncEnd = commonSource.indexOf("process_started_at() {");
assert.ok(syncStart >= 0 && syncEnd > syncStart, "could not locate appearance sync helpers");
const syncChunk = commonSource.slice(syncStart, syncEnd);

function runSyncAppearance(sandbox) {
  return new Promise((resolve, reject) => {
    const script = [
      "set -eu",
      'NODE="$DREAM_SKIN_TEST_NODE"',
      'SCRIPT_DIR="$DREAM_SKIN_TEST_SCRIPTS"',
      'CONFIG_PATH="$HOME/config.toml"',
      'THEME_BACKUP_PATH="$HOME/theme-backup.json"',
      'THEME_DIR="$HOME/theme"',
      'eval "$DREAM_SKIN_SYNC_CHUNK"',
      "sync_appearance_pin",
    ].join("\n");
    const child = spawn("/bin/bash", ["-c", script], {
      env: {
        ...process.env,
        HOME: sandbox,
        XDG_STATE_HOME: path.join(sandbox, "state"),
        XDG_CONFIG_HOME: path.join(sandbox, "config"),
        XDG_DATA_HOME: path.join(sandbox, "data"),
        CODEX_HOME: path.join(sandbox, "codex"),
        DREAM_SKIN_TEST_NODE: process.execPath,
        DREAM_SKIN_TEST_SCRIPTS: path.resolve(here, "../scripts"),
        DREAM_SKIN_SYNC_CHUNK: syncChunk,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function makeSyncSandbox(name, appearance, configText) {
  const sandbox = path.join(tempRoot, name);
  await fs.mkdir(path.join(sandbox, "theme"), { recursive: true });
  await fs.writeFile(path.join(sandbox, "config.toml"), configText);
  await fs.writeFile(path.join(sandbox, "theme", "theme.json"), JSON.stringify({ appearance }));
  return sandbox;
}

async function setSyncTheme(sandbox, appearance) {
  await fs.writeFile(path.join(sandbox, "theme", "theme.json"), JSON.stringify({ appearance }));
}

async function assertRejectedWithoutWrites(label, content) {
  const config = path.join(tempRoot, `${label}.toml`);
  const backup = path.join(tempRoot, `${label}-backup.json`);
  await fs.writeFile(config, content);
  await assert.rejects(runThemeConfig("install", config, backup, "dark"), /TOML|array|multiline/i);
  assert.equal(await fs.readFile(config, "utf8"), content);
  await assert.rejects(fs.access(backup), { code: "ENOENT" });
  await assert.rejects(fs.access(`${config}.dream-skin.lock`), { code: "ENOENT" });
}

try {
  const config = path.join(tempRoot, "multiline-arrays.toml");
  const backup = path.join(tempRoot, "multiline-arrays-backup.json");
  const original = `model = "gpt-5"
features = [
  "hash # stays inside the string",
  "brackets [stay] inside the string", # ignored comment brackets []
  ["nested", "array"],
]

[desktop]
rows = [
  ["one", "two"], # an unrelated desktop array
  ["three", "[desktop]"],
]
appearanceTheme = "system"
appearanceDarkCodeThemeId = "vscode-dark"
keepMe = true

[mcp_servers.example]
args = [
  "--flag",
  "value#with-hash",
]
`;
  await fs.writeFile(config, original);

  await runThemeConfig("install", config, backup, "dark");
  const installed = await fs.readFile(config, "utf8");
  assert.equal(
    installed,
    original.replace('appearanceTheme = "system"', 'appearanceTheme = "dark"'),
  );
  const saved = JSON.parse(await fs.readFile(backup, "utf8"));
  assert.deepEqual(saved.values, {
    appearanceTheme: 'appearanceTheme = "system"',
    appearanceDarkCodeThemeId: 'appearanceDarkCodeThemeId = "vscode-dark"',
  });
  assert.equal(saved.pinnedAppearance, "dark");

  await runThemeConfig("restore", config, backup);
  assert.equal(await fs.readFile(config, "utf8"), original);
  await assert.rejects(fs.access(backup), { code: "ENOENT" });

  await assertRejectedWithoutWrites(
    "unterminated-array",
    'features = [\n  "one",\n\n[desktop]\nappearanceTheme = "system"\n',
  );
  await assertRejectedWithoutWrites(
    "unmatched-array-bracket",
    'features = ]\n\n[desktop]\nappearanceTheme = "system"\n',
  );
  await assertRejectedWithoutWrites(
    "multiline-managed-setting",
    '[desktop]\nappearanceTheme = [\n  "dark",\n]\n',
  );

  const syncOriginal = '[desktop]\nappearanceTheme = "system"\nkeepMe = true\n';

  // First use of a none theme must not create a backup, lock, or config edit.
  const initialNone = await makeSyncSandbox("sync-initial-none", "none", syncOriginal);
  const initialFiles = (await fs.readdir(initialNone, { recursive: true })).sort();
  let result = await runSyncAppearance(initialNone);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(initialNone, "config.toml"), "utf8"), syncOriginal);
  await assert.rejects(fs.access(path.join(initialNone, "theme-backup.json")), { code: "ENOENT" });
  await assert.rejects(fs.access(path.join(initialNone, "config.toml.dream-skin.lock")), { code: "ENOENT" });
  assert.deepEqual((await fs.readdir(initialNone, { recursive: true })).sort(), initialFiles);

  const initialNoneFixed = await makeSyncSandbox(
    "sync-initial-none-fixed",
    "none",
    '[desktop]\nappearanceTheme = "light"\nkeepMe = true\n',
  );
  const initialFixedText = await fs.readFile(path.join(initialNoneFixed, "config.toml"), "utf8");
  result = await runSyncAppearance(initialNoneFixed);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(initialNoneFixed, "config.toml"), "utf8"), initialFixedText);
  await assert.rejects(fs.access(path.join(initialNoneFixed, "theme-backup.json")), { code: "ENOENT" });

  // A fixed-appearance theme followed by none restores the original line only
  // while the config still contains the exact pin Dream Skin wrote.
  const fixedNone = await makeSyncSandbox("sync-fixed-none", "light", syncOriginal);
  result = await runSyncAppearance(fixedNone);
  assert.equal(result.code, 0, result.stderr);
  assert.match(await fs.readFile(path.join(fixedNone, "config.toml"), "utf8"), /appearanceTheme = "light"/);
  const fixedBackup = JSON.parse(await fs.readFile(path.join(fixedNone, "theme-backup.json"), "utf8"));
  assert.equal(fixedBackup.pinnedAppearance, "light");
  await setSyncTheme(fixedNone, "none");
  result = await runSyncAppearance(fixedNone);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(fixedNone, "config.toml"), "utf8"), syncOriginal);
  assert.equal(JSON.parse(await fs.readFile(path.join(fixedNone, "theme-backup.json"), "utf8")).pinnedAppearance, null);
  await setSyncTheme(fixedNone, "auto");
  result = await runSyncAppearance(fixedNone);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(fixedNone, "config.toml"), "utf8"), syncOriginal);

  // A user edit after the fixed pin must survive switching to none.
  const editedNone = await makeSyncSandbox("sync-user-edit", "light", syncOriginal);
  result = await runSyncAppearance(editedNone);
  assert.equal(result.code, 0, result.stderr);
  const userEdited = syncOriginal.replace('appearanceTheme = "system"', 'appearanceTheme = "dark"');
  await fs.writeFile(path.join(editedNone, "config.toml"), userEdited);
  await setSyncTheme(editedNone, undefined);
  result = await runSyncAppearance(editedNone);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(editedNone, "config.toml"), "utf8"), userEdited);
  assert.equal(JSON.parse(await fs.readFile(path.join(editedNone, "theme-backup.json"), "utf8")).pinnedAppearance, null);
  result = await runSyncAppearance(editedNone);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(editedNone, "config.toml"), "utf8"), userEdited);

  const editedConfig = path.join(editedNone, "config.toml");
  const editedBackup = path.join(editedNone, "theme-backup.json");
  await runThemeConfig("restore", editedConfig, editedBackup);
  assert.equal(await fs.readFile(editedConfig, "utf8"), userEdited);

  const deleted = syncOriginal.replace('appearanceTheme = "system"\n', "");
  await fs.writeFile(editedConfig, syncOriginal);
  await setSyncTheme(editedNone, "light");
  assert.equal((await runSyncAppearance(editedNone)).code, 0);
  await fs.writeFile(editedConfig, deleted);
  assert.equal((await runSyncAppearance(editedNone)).code, 0);
  assert.equal(await fs.readFile(editedConfig, "utf8"), deleted);
  await runThemeConfig("restore", editedConfig, editedBackup);
  assert.equal(await fs.readFile(editedConfig, "utf8"), deleted);

  await fs.writeFile(editedConfig, syncOriginal);
  assert.equal((await runSyncAppearance(editedNone)).code, 0);
  await fs.writeFile(editedConfig, userEdited);
  await setSyncTheme(editedNone, "auto");
  assert.equal((await runSyncAppearance(editedNone)).code, 0);
  assert.equal(await fs.readFile(editedConfig, "utf8"), syncOriginal);

  // A legacy backup without an owner marker cannot prove the pin is ours.
  const legacyPinned = '[desktop]\nappearanceTheme = "light"\nkeepMe = true\n';
  const legacySandbox = await makeSyncSandbox("sync-legacy-backup", "none", legacyPinned);
  await fs.writeFile(path.join(legacySandbox, "theme-backup.json"), JSON.stringify({
    schemaVersion: 1,
    platform: "darwin",
    createdAt: new Date().toISOString(),
    configPath: path.join(legacySandbox, "config.toml"),
    values: { appearanceTheme: 'appearanceTheme = "system"', appearanceDarkCodeThemeId: null },
  }));
  result = await runSyncAppearance(legacySandbox);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(legacySandbox, "config.toml"), "utf8"), legacyPinned);

  // A corrupt backup fails closed without rewriting config; the start wrapper
  // treats the non-zero sync as a warning instead of aborting launch.
  const corruptSandbox = await makeSyncSandbox("sync-corrupt-backup", "none", legacyPinned);
  const corruptBackup = path.join(corruptSandbox, "theme-backup.json");
  await fs.writeFile(corruptBackup, "{broken");
  result = await runSyncAppearance(corruptSandbox);
  assert.notEqual(result.code, 0);
  assert.equal(await fs.readFile(path.join(corruptSandbox, "config.toml"), "utf8"), legacyPinned);
  assert.equal(await fs.readFile(corruptBackup, "utf8"), "{broken");
  await assert.rejects(fs.access(path.join(corruptSandbox, "config.toml.dream-skin.lock")), { code: "ENOENT" });
  const startScript = await fs.readFile(path.resolve(here, "../scripts/start-dream-skin-macos.sh"), "utf8");
  assert.match(startScript, /sync_appearance_pin >\/dev\/null/);

  console.log("PASS: theme config preserves multiline arrays, protects user edits, and safely releases owned none pins.");
} finally {
  await fs.rm(tempRoot, { recursive: true, force: true });
}
