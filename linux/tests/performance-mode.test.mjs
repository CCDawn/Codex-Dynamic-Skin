import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  DEFAULT_PERFORMANCE_MODE,
  PERFORMANCE_MODE_FILENAME,
  PERFORMANCE_MODES,
  normalizePerformanceMode,
  performanceModePath,
  readPerformanceModeSettings,
  savePerformanceMode,
  validatePerformanceModeDocument,
} from "../scripts/performance-mode.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const linuxRoot = path.resolve(here, "..");
const dreamskinEntry = path.join(linuxRoot, "scripts", "dreamskin.sh");
const performanceModule = path.join(linuxRoot, "scripts", "performance-mode.mjs");

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-performance-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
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

function cliEnv(root, { omitDataHome = false } = {}) {
  const home = path.join(root, "home");
  const env = {
    ...process.env,
    HOME: home,
    NODE: process.execPath,
    XDG_STATE_HOME: path.join(root, "state"),
    XDG_DATA_HOME: path.join(root, "data"),
    XDG_CONFIG_HOME: path.join(root, "config"),
  };
  if (omitDataHome) delete env.XDG_DATA_HOME;
  return env;
}

test("performance mode schema accepts only local smooth/balanced/saver values", () => {
  assert.equal(DEFAULT_PERFORMANCE_MODE, "smooth");
  assert.deepEqual(PERFORMANCE_MODES, ["smooth", "balanced", "saver"]);
  assert.equal(normalizePerformanceMode("saver"), "saver");
  for (const invalid of [undefined, null, "turbo", "", " smooth ", 1]) {
    assert.equal(normalizePerformanceMode(invalid), "smooth");
  }
  for (const mode of PERFORMANCE_MODES) {
    assert.deepEqual(validatePerformanceModeDocument({ schemaVersion: 1, mode }), {
      schemaVersion: 1,
      mode,
    });
  }
  assert.deepEqual(validatePerformanceModeDocument({
    schemaVersion: 1, mode: "balanced", future: { keep: true },
  }), { schemaVersion: 1, mode: "balanced" });
  for (const value of [null, [], {}, "smooth", { schemaVersion: 2, mode: "smooth" },
    { schemaVersion: "1", mode: "smooth" }, { schemaVersion: 1, mode: "turbo" },
    { schemaVersion: 1, mode: true }, { schemaVersion: 1 }]) {
    assert.throws(() => validatePerformanceModeDocument(value), /Invalid performance mode/);
  }
});

test("bounded preference reads fall back only on absence and reject damaged files", async (t) => {
  const root = await fixture(t);
  const preferencesPath = path.join(root, "data", "CodexDreamSkin", "theme-preferences.json");
  const filename = performanceModePath(preferencesPath);
  assert.equal(filename, path.join(root, "data", "CodexDreamSkin", PERFORMANCE_MODE_FILENAME));
  assert.deepEqual(await readPerformanceModeSettings(filename), { mode: "smooth", saved: false });

  await fs.mkdir(path.dirname(filename), { recursive: true });
  for (const mode of PERFORMANCE_MODES) {
    await fs.writeFile(filename, JSON.stringify({ schemaVersion: 1, mode }));
    assert.deepEqual(await readPerformanceModeSettings(filename), { mode, saved: true });
  }
  await fs.writeFile(filename, `\uFEFF${JSON.stringify({ schemaVersion: 1, mode: "saver" })}\n`);
  assert.deepEqual(await readPerformanceModeSettings(filename), { mode: "saver", saved: true });

  const secret = "DO_NOT_ECHO_THIS_VALUE";
  for (const content of ["", "x".repeat(1025), `{"schemaVersion":1,"mode":"${secret}"}`, `{bad ${secret}`,
    JSON.stringify({ schemaVersion: 2, mode: "saver" }),
    JSON.stringify({ schemaVersion: 1, mode: "unlimited" })]) {
    await fs.writeFile(filename, content);
    await assert.rejects(readPerformanceModeSettings(filename), (error) => {
      assert.equal(error.message.includes(secret), false);
      return true;
    });
  }

  await fs.rm(filename);
  const external = path.join(root, "external.json");
  await fs.writeFile(external, JSON.stringify({ schemaVersion: 1, mode: "balanced" }));
  await fs.symlink(external, filename);
  await assert.rejects(readPerformanceModeSettings(filename), /regular local file/);
  assert.deepEqual(JSON.parse(await fs.readFile(external, "utf8")), { schemaVersion: 1, mode: "balanced" });
});

test("mode writes are private, atomic and preserve animation and theme preferences", async (t) => {
  const root = await fixture(t);
  const dataDir = path.join(root, "data", "CodexDreamSkin");
  const preferencesPath = path.join(dataDir, "theme-preferences.json");
  const performancePath = performanceModePath(preferencesPath);
  const animationPath = path.join(root, "state", "animation.json");
  await fs.mkdir(path.dirname(animationPath), { recursive: true });
  const preferences = {
    schemaVersion: 1,
    themes: { "perf-theme": { transparency: 35 } },
    wallpaperOpacity: { "perf-theme": 0.2 },
    note: { keep: true },
  };
  const animation = { schemaVersion: 1, enabled: true, preset: "starfield", power: "low" };
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(preferencesPath, JSON.stringify(preferences, null, 2));
  await fs.writeFile(animationPath, JSON.stringify(animation));
  const preferencesBefore = await fs.readFile(preferencesPath, "utf8");
  const animationBefore = await fs.readFile(animationPath, "utf8");

  for (const mode of PERFORMANCE_MODES) {
    await savePerformanceMode(mode, { preferencesPath });
    assert.deepEqual(JSON.parse(await fs.readFile(performancePath, "utf8")), {
      schemaVersion: 1,
      mode,
    });
    assert.equal((await fs.stat(performancePath)).mode & 0o777, 0o600);
    assert.equal(await fs.readFile(preferencesPath, "utf8"), preferencesBefore);
    assert.equal(await fs.readFile(animationPath, "utf8"), animationBefore);
    assert.deepEqual((await fs.readdir(dataDir)).sort(), ["performance-mode.json", "theme-preferences.json"]);
  }

  const beforeInvalid = await fs.readFile(performancePath, "utf8");
  for (const invalid of ["turbo", "", null, undefined, " smooth "]) {
    await assert.rejects(savePerformanceMode(invalid, { preferencesPath }), /Invalid performance mode/);
  }
  assert.equal(await fs.readFile(performancePath, "utf8"), beforeInvalid);

  await fs.writeFile(performancePath, "{corrupt");
  await assert.rejects(readPerformanceModeSettings(performancePath), /not valid JSON/);
  await savePerformanceMode("balanced", { preferencesPath });
  assert.deepEqual(await readPerformanceModeSettings(performancePath), { mode: "balanced", saved: true });

  await fs.rm(performancePath);
  const external = path.join(root, "external.json");
  await fs.writeFile(external, JSON.stringify({ schemaVersion: 1, mode: "saver" }));
  const externalBefore = await fs.readFile(external, "utf8");
  await fs.symlink(external, performancePath);
  await assert.rejects(savePerformanceMode("smooth", { preferencesPath }), /Refusing/);
  await fs.rm(performancePath);
  await fs.link(external, performancePath);
  await assert.rejects(savePerformanceMode("smooth", { preferencesPath }), /Refusing/);
  assert.equal(await fs.readFile(external, "utf8"), externalBefore);
  await fs.rm(performancePath);

  const realDir = path.join(root, "real-data", "CodexDreamSkin");
  await fs.mkdir(realDir, { recursive: true });
  const linkedDir = path.join(root, "linked-data", "CodexDreamSkin");
  await fs.mkdir(path.dirname(linkedDir), { recursive: true });
  await fs.symlink(realDir, linkedDir);
  await assert.rejects(savePerformanceMode("saver", {
    preferencesPath: path.join(linkedDir, "theme-preferences.json"),
  }), /linked redirects/);
  assert.deepEqual(await fs.readdir(realDir), []);
});

test("Linux CLI and menu expose all three modes, status, reset and corrupt-config recovery", async (t) => {
  const root = await fixture(t);
  const env = cliEnv(root);
  const dataDir = path.join(root, "data", "CodexDreamSkin");
  const performancePath = path.join(dataDir, PERFORMANCE_MODE_FILENAME);
  const preferencesPath = path.join(dataDir, "theme-preferences.json");
  const animationPath = path.join(root, "state", "codex-dream-skin", "animation.json");

  let result = runDreamskin(["p", "status"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /流畅/);
  assert.match(result.stdout, /smooth/);
  assert.match(result.stdout, /默认/);
  await assert.rejects(fs.access(performancePath));

  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(preferencesPath, JSON.stringify({
    schemaVersion: 1,
    themes: { "perf-theme": { transparency: 25 } },
    wallpaperOpacity: { "perf-theme": 0.4 },
  }));
  await fs.mkdir(path.dirname(animationPath), { recursive: true });
  await fs.writeFile(animationPath, JSON.stringify({
    schemaVersion: 1, enabled: true, preset: "starfield", power: "low",
  }));
  const preferencesBefore = await fs.readFile(preferencesPath, "utf8");
  const animationBefore = await fs.readFile(animationPath, "utf8");

  result = runDreamskin(["performance", "set", "balanced"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(await fs.readFile(performancePath, "utf8")), {
    schemaVersion: 1, mode: "balanced",
  });
  assert.equal((await fs.stat(performancePath)).mode & 0o777, 0o600);
  result = runDreamskin(["performance", "status"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /均衡/);
  assert.match(result.stdout, /balanced/);
  assert.match(result.stdout, /已自定义/);

  result = runDreamskin(["P", "saver"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(await fs.readFile(performancePath, "utf8")).mode, "saver");
  result = runDreamskin(["performance", "status"], env);
  assert.match(result.stdout, /节能/);

  result = runDreamskin(["performance", "reset"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(await fs.readFile(performancePath, "utf8")), {
    schemaVersion: 1, mode: "smooth",
  });
  result = runDreamskin(["performance", "status"], env);
  assert.match(result.stdout, /流畅/);
  assert.match(result.stdout, /默认/);
  assert.equal(await fs.readFile(preferencesPath, "utf8"), preferencesBefore);
  assert.equal(await fs.readFile(animationPath, "utf8"), animationBefore);

  await fs.writeFile(performancePath, "{broken");
  result = runDreamskin(["performance", "status"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /流畅/);
  assert.match(result.stdout, /回退默认/);
  assert.match(result.stderr, /回退到默认的流畅档/);
  const broken = await fs.readFile(performancePath, "utf8");
  for (const args of [
    ["performance", "set", "turbo"],
    ["performance", "set", "balanced", "extra"],
    ["performance", "status", "extra"],
    ["performance", "reset", "extra"],
    ["performance", "unknown"],
    ["performance", "--preferences", path.join(root, "evil.json"), "set", "balanced"],
  ]) {
    const invalid = runDreamskin(args, env);
    assert.notEqual(invalid.status, 0, args.join(" "));
  }
  assert.equal(await fs.readFile(performancePath, "utf8"), broken);
  const evil = path.join(root, "evil.json");
  for (const args of [
    ["--preferences", evil, "set", "balanced"],
    ["status", "--preferences", evil],
    ["set", "balanced", "extra"],
    ["set", "balanced", "--state-root", path.join(root, "other")],
  ]) {
    const invalid = spawnSync(process.execPath, [performanceModule, ...args], { env, encoding: "utf8" });
    assert.notEqual(invalid.status, 0, args.join(" "));
  }
  await assert.rejects(fs.access(evil));
  assert.equal(await fs.readFile(performancePath, "utf8"), broken);
  assert.equal(await fs.readFile(preferencesPath, "utf8"), preferencesBefore);
  assert.equal(await fs.readFile(animationPath, "utf8"), animationBefore);

  result = runDreamskin(["performance", "set", "saver"], env);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(await fs.readFile(performancePath, "utf8")).mode, "saver");

  const menu = spawnSync("/bin/bash", [
    "-c", 'source "$1" --self-test-source; menu_loop', "--", dreamskinEntry,
  ], { env, input: "P\n2\n0\n", encoding: "utf8" });
  assert.equal(menu.status, 0, menu.stderr);
  assert.match(menu.stdout, /P  性能档位/);
  assert.match(menu.stdout, /性能档位：/);
  assert.match(menu.stdout, /均衡/);
  assert.equal(JSON.parse(await fs.readFile(performancePath, "utf8")).mode, "balanced");

  const homeOnlyRoot = await fixture(t);
  const homeEnv = cliEnv(homeOnlyRoot, { omitDataHome: true });
  result = runDreamskin(["performance", "set", "saver"], homeEnv);
  assert.equal(result.status, 0, result.stderr);
  const fallbackPath = path.join(homeOnlyRoot, "home", ".local", "share", "CodexDreamSkin", PERFORMANCE_MODE_FILENAME);
  assert.equal(JSON.parse(await fs.readFile(fallbackPath, "utf8")).mode, "saver");
});
