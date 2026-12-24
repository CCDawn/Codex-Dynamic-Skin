import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import vm from "node:vm";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyToSession,
  isOpacityOnlyThemeChange,
  loadTheme,
  loadPayload,
  setOpacityOnSession,
  setPosterTransport,
  setStreamCspBypass,
  transferVideoToSession,
} from "../scripts/injector.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const windowsRoot = path.resolve(here, "..");
const injectorPath = path.resolve(here, "../scripts/injector.mjs");
const managerCommandPath = path.resolve(here, "../scripts/manager-command.ps1");
// Windows may expose TEMP as an 8.3 alias. Use a canonical test state root
// for both media and preferences, just as the installed manager does.
const temporary = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), "codex-dream-skin-video-"));
const themeDirectory = path.join(temporary, "theme");
const videoPath = path.join(themeDirectory, "loop.mp4");

const runInjector = (directory, extraEnv = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [
    injectorPath,
    "--check-payload",
    "--theme-dir", directory,
  ], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...extraEnv },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.once("error", reject);
  child.once("close", (code) => resolve({ code, stdout, stderr }));
});

const runManagerCommand = (argumentsList) => new Promise((resolve, reject) => {
  const child = spawn("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    managerCommandPath,
    ...argumentsList,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const stdout = [];
  const stderr = [];
  child.stdout.on("data", (chunk) => { stdout.push(chunk); });
  child.stderr.on("data", (chunk) => { stderr.push(chunk); });
  child.once("error", reject);
  child.once("close", (code) => resolve({
    code,
    stdout: Buffer.concat(stdout),
    stderr: Buffer.concat(stderr).toString("utf8"),
  }));
});

try {
  await fs.mkdir(themeDirectory, { recursive: true });
  const videoBytes = Buffer.alloc(900_000, 0x2a);
  videoBytes.writeUInt32BE(24, 0);
  videoBytes.write("ftyp", 4, "ascii");
  videoBytes.write("isom", 8, "ascii");
  await fs.writeFile(videoPath, videoBytes);
  await fs.writeFile(path.join(themeDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "video-fixture",
    name: "Video Fixture",
    image: "loop.mp4",
    appearance: "dark",
    media: { type: "video", playbackRate: 1.25, opacity: 0.4 },
    art: { focusX: 0.5, focusY: 0.5, safeArea: "center", taskMode: "ambient" },
  }));

  // Profile proxies are only trusted in the manager's active-theme directory.
  const active = path.join(temporary, "active-theme");
  const cache = path.join(temporary, "media-cache");
  const options = { preferencesPath: path.join(temporary, "theme-preferences.json") };
  const modeFile = path.join(temporary, "performance-mode.json");
  const source = path.join(active, "loop.mp4");
  const proxy = "media-cache/local-0123456789abcdef-900000-1234-1920x1080-30fps.mp4";
  await fs.mkdir(active);
  await fs.mkdir(cache);
  await fs.copyFile(videoPath, source);
  const config = JSON.parse(await fs.readFile(path.join(themeDirectory, "theme.json"), "utf8"));
  config.performanceMode = "balanced"; // Theme metadata cannot change local settings.
  config.media.proxy = proxy;
  await fs.writeFile(path.join(active, "theme.json"), JSON.stringify(config));
  await fs.writeFile(path.join(temporary, proxy), videoBytes.subarray(0, 600000));
  const original = await loadTheme(active, options);
  assert.equal(original.theme.performanceMode, "smooth");
  assert.equal(original.mediaPath, await fs.realpath(source));
  await fs.writeFile(modeFile, JSON.stringify({schemaVersion: 1, mode: "balanced"}));
  const capped = await loadTheme(active, options);
  assert.equal(capped.theme.performanceMode, "balanced");
  assert.equal(capped.mediaPath, await fs.realpath(path.join(temporary, proxy)));
  assert.equal(capped.theme.media.playbackRate, 1.25);
  assert.equal(capped.theme.media.opacity, 0.4);
  assert.notEqual(capped.fingerprint, original.fingerprint);
  assert.equal(isOpacityOnlyThemeChange(capped, original), false);
  await fs.writeFile(modeFile, JSON.stringify({schemaVersion: 1, mode: "saver"}));
  const saver = await loadTheme(active, options);
  assert.equal(saver.mediaPath, original.mediaPath, "Never play a different profile's proxy");
  assert.notEqual(saver.fingerprint, original.fingerprint);
  await fs.writeFile(modeFile, JSON.stringify({schemaVersion: 1, mode: "balanced"}));
  await fs.writeFile(path.join(temporary, proxy), "damaged cache");
  assert.equal((await loadTheme(active, options)).mediaPath, original.mediaPath);
  await fs.unlink(path.join(temporary, proxy));
  assert.equal((await loadTheme(active, options)).mediaPath, original.mediaPath);
  await fs.writeFile(modeFile, "{invalid");
  assert.equal((await loadTheme(active, options)).theme.performanceMode, "smooth");
  await fs.unlink(modeFile);

  const checked = await runInjector(themeDirectory);
  assert.equal(checked.code, 0, checked.stderr);
  const summary = JSON.parse(checked.stdout);
  assert.equal(summary.media.type, "video");
  assert.equal(summary.media.mime, "video/mp4");
  assert.equal(summary.media.size, videoBytes.length);
  assert.equal(summary.media.opacity, 0.4);
  assert.ok(summary.payloadBytes < videoBytes.length,
    "The CDP bootstrap payload must not embed the complete video.");

  // Remote-session poster transport: CODEX_DREAM_SKIN_POSTER stamps
  // media.transport into the theme (and therefore the payload + revision) so
  // the renderer captures one frame instead of decoding continuously.
  const posterChecked = await runInjector(themeDirectory, { CODEX_DREAM_SKIN_POSTER: "1" });
  assert.equal(posterChecked.code, 0, posterChecked.stderr);
  const posterSummary = JSON.parse(posterChecked.stdout);
  assert.equal(posterSummary.media.transport, "poster");
  assert.equal(posterSummary.media.type, "video");

  setPosterTransport(true);
  const posterPayload = await loadPayload(themeDirectory);
  setPosterTransport(false);
  const videoPayload = await loadPayload(themeDirectory);
  assert.equal(posterPayload.theme.media.transport, "poster");
  assert.equal(videoPayload.theme.media.transport, undefined);
  assert.ok(posterPayload.payload.includes('\\"transport\\":\\"poster\\"')
    || posterPayload.payload.includes('"transport":"poster"'));
  assert.notEqual(posterPayload.revision, videoPayload.revision,
    "Poster transport must produce a distinct payload revision.");

  const rendererSource = await fs.readFile(
    path.join(windowsRoot, "assets", "renderer-inject.js"), "utf8");
  assert.match(rendererSource, /applyPosterFromMedia/,
    "The bundled renderer must carry the poster capture path.");
  assert.match(rendererSource, /transport === "poster"/);
  assert.match(rendererSource, /transport: videoConfig\.transport/,
    "The renderer state config must expose the active transport.");

  const streamThemeDirectory = path.join(temporary, "scene-stream-theme");
  const streamUrl = "http://127.0.0.1:17866/1234567890abcdef1234567890abcdef/stream.mp4";
  await fs.mkdir(streamThemeDirectory);
  await fs.copyFile(
    path.join(windowsRoot, "assets", "blank.png"),
    path.join(streamThemeDirectory, "preview.png"),
  );
  await fs.writeFile(path.join(streamThemeDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "scene-stream-fixture",
    name: "Scene Stream Fixture",
    image: "preview.png",
    media: {
      type: "scene",
      streamUrl,
      codec: "avc1.42c01f",
      opacity: 0.7,
    },
  }));
  const streamChecked = await runInjector(streamThemeDirectory);
  assert.equal(streamChecked.code, 0, streamChecked.stderr);
  const streamSummary = JSON.parse(streamChecked.stdout);
  assert.equal(streamSummary.media.type, "video");
  assert.equal(streamSummary.media.streamUrl, streamUrl);
  assert.equal(streamSummary.media.codec, "avc1.42c01f");
  assert.equal(streamSummary.media.mime, "video/mp4");

  const remoteStreamDirectory = path.join(temporary, "remote-scene-stream-theme");
  await fs.mkdir(remoteStreamDirectory);
  await fs.copyFile(
    path.join(windowsRoot, "assets", "blank.png"),
    path.join(remoteStreamDirectory, "preview.png"),
  );
  await fs.writeFile(path.join(remoteStreamDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "remote-scene-stream-fixture",
    image: "preview.png",
    media: {
      type: "scene",
      streamUrl: "http://192.168.1.5:17866/1234567890abcdef1234567890abcdef/stream.mp4",
      codec: "avc1.42c01f",
    },
  }));
  const rejectedRemoteStream = await runInjector(remoteStreamDirectory);
  assert.notEqual(rejectedRemoteStream.code, 0);
  assert.match(rejectedRemoteStream.stderr, /loopback/i);

  const steamLibrary = path.join(temporary, "Steam Library");
  const workshopRoot = path.join(
    steamLibrary,
    "steamapps",
    "workshop",
    "content",
    "431960",
  );
  const workshopId = "1234567890";
  const workshopDirectory = path.join(workshopRoot, workshopId);
  const referencedThemeDirectory = path.join(temporary, "referenced-theme");
  await fs.mkdir(workshopDirectory, { recursive: true });
  await fs.mkdir(referencedThemeDirectory);
  await fs.copyFile(videoPath, path.join(workshopDirectory, "wallpaper.mp4"));
  await fs.writeFile(path.join(workshopDirectory, "project.json"), JSON.stringify({
    type: "video",
    file: "wallpaper.mp4",
    title: "本地动态壁纸",
  }));
  const sceneWorkshopId = "1234567891";
  const sceneWorkshopDirectory = path.join(workshopRoot, sceneWorkshopId);
  await fs.mkdir(sceneWorkshopDirectory);
  await fs.writeFile(path.join(sceneWorkshopDirectory, "project.json"), JSON.stringify({
    type: "scene",
    file: "scene.json",
    title: "本地场景壁纸",
  }));
  await fs.writeFile(path.join(sceneWorkshopDirectory, "scene.pkg"), Buffer.alloc(1024, 0x5a));
  await fs.copyFile(
    path.join(windowsRoot, "assets", "blank.png"),
    path.join(sceneWorkshopDirectory, "preview.png"),
  );
  await fs.writeFile(path.join(referencedThemeDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "wallpaper-engine-fixture",
    name: "Wallpaper Engine Fixture",
    image: "wallpaper.mp4",
    media: {
      type: "video",
      source: "wallpaper-engine-local",
      workshopId,
      workshopRoot,
      relativePath: "wallpaper.mp4",
    },
  }));
  const referenced = await runInjector(referencedThemeDirectory);
  assert.equal(referenced.code, 0, referenced.stderr);
  const referencedSummary = JSON.parse(referenced.stdout);
  assert.equal(referencedSummary.media.type, "video");
  assert.equal(referencedSummary.media.size, videoBytes.length);

  if (process.platform === "win32") {
    const managerListing = await runManagerCommand([
      "-Action", "ListWallpaperEngine",
      "-SteamLibraryPath", steamLibrary,
    ]);
    assert.equal(managerListing.code, 0, managerListing.stderr);
    const managerPayload = JSON.parse(managerListing.stdout.toString("utf8"));
    assert.equal(managerPayload.items.find((item) => item.workshopId === workshopId)?.name, "本地动态壁纸",
      "Manager command JSON must stay UTF-8 when the Wallpaper Engine title contains Chinese.");
    const listedScene = managerPayload.items.find((item) => item.workshopId === sceneWorkshopId);
    assert.equal(listedScene?.name, "本地场景壁纸");
    assert.equal(listedScene?.mediaType, "scene");
    assert.equal(listedScene?.relativePath, "scene.pkg");

    const sceneStateRoot = path.join(temporary, "scene-state");
    const deadStreamUrl = "http://127.0.0.1:1/1234567890abcdef1234567890abcdef/stream.mp4";
    const rejectedDeadStream = await runManagerCommand([
      "-Action", "UseSceneStream",
      "-Path", path.join(sceneWorkshopDirectory, "scene.pkg"),
      "-StreamUrl", deadStreamUrl,
      "-StateRoot", sceneStateRoot,
    ]);
    assert.notEqual(rejectedDeadStream.code, 0, "UseSceneStream must refuse dead scene streams.");
    assert.match(rejectedDeadStream.stderr, /场景流不可用/);
    const rejectedStateTheme = JSON.parse(
      await fs.readFile(path.join(sceneStateRoot, "active-theme", "theme.json"), "utf8"));
    assert.equal(rejectedStateTheme.media?.streamUrl, undefined,
      "A rejected scene stream must not write a dead stream theme.");

    // Set-DreamSkinActiveSceneStreamTheme probes the loopback stream before it
    // writes any theme, so the fixture must serve the endpoint for the happy path.
    const sceneStreamServer = http.createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "video/mp4" });
      response.end(Buffer.alloc(1024, 0x5a));
    });
    await new Promise((resolve, reject) => {
      sceneStreamServer.once("error", reject);
      sceneStreamServer.listen(17866, "127.0.0.1", resolve);
    });
    try {
      const sceneApplied = await runManagerCommand([
        "-Action", "UseSceneStream",
        "-Path", path.join(sceneWorkshopDirectory, "scene.pkg"),
        "-StreamUrl", streamUrl,
        "-StateRoot", sceneStateRoot,
      ]);
      assert.equal(sceneApplied.code, 0, sceneApplied.stderr);
      const sceneAppliedPayload = JSON.parse(sceneApplied.stdout.toString("utf8"));
      assert.equal(sceneAppliedPayload.mediaType, "scene");
      const checkedAppliedScene = await runInjector(path.join(sceneStateRoot, "active-theme"));
      assert.equal(checkedAppliedScene.code, 0, checkedAppliedScene.stderr);
      assert.equal(JSON.parse(checkedAppliedScene.stdout).media.streamUrl, streamUrl);
    } finally {
      await new Promise((resolve) => sceneStreamServer.close(resolve));
    }
  }

  const escapedReferenceDirectory = path.join(temporary, "escaped-reference");
  await fs.mkdir(escapedReferenceDirectory);
  await fs.writeFile(path.join(escapedReferenceDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "escaped-wallpaper-engine-fixture",
    image: "../wallpaper.mp4",
    media: {
      type: "video",
      source: "wallpaper-engine-local",
      workshopId,
      workshopRoot,
      relativePath: "../wallpaper.mp4",
    },
  }));
  const escapedReference = await runInjector(escapedReferenceDirectory);
  assert.notEqual(escapedReference.code, 0);
  assert.match(escapedReference.stderr, /remain inside|relative path/i);

  const macPaletteDirectory = path.join(temporary, "mac-palette");
  await fs.mkdir(macPaletteDirectory);
  await fs.copyFile(videoPath, path.join(macPaletteDirectory, "loop.mp4"));
  await fs.writeFile(path.join(macPaletteDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "mac-palette-fixture",
    image: "loop.mp4",
    colors: { accent: "#c93d4c" },
    media: { type: "video" },
  }));
  const macPaletteChecked = await runInjector(macPaletteDirectory);
  assert.equal(macPaletteChecked.code, 0, macPaletteChecked.stderr);
  const macPaletteSummary = JSON.parse(macPaletteChecked.stdout);
  assert.deepEqual(macPaletteSummary.palette, { accent: "#c93d4c" },
    "Windows must map the macOS colors.accent field to its palette contract.");

  const expressions = [];
  const session = {
    async evaluate(expression) {
      expressions.push(expression);
      return true;
    },
  };
  const transferred = await transferVideoToSession(session, {
    mediaPath: videoPath,
    mediaMime: "video/mp4",
    mediaSize: videoBytes.length,
  });
  assert.equal(transferred.bytes, videoBytes.length);
  assert.ok(transferred.chunks >= 2, "The fixture should exercise chunked CDP transfer.");
  assert.match(expressions[0], /\.beginMedia\(/);
  assert.match(expressions.at(-1), /\.commitMedia\(\)/);
  assert.ok(expressions.slice(1, -1).every((expression) => expression.includes(".appendMedia(")));
  assert.ok(expressions.every((expression) => Buffer.byteLength(expression) < 1024 * 1024));

  const opacityExpressions = [];
  const opacitySession = {
    async evaluate(expression) {
      opacityExpressions.push(expression);
      return true;
    },
  };
  assert.equal(await setOpacityOnSession(opacitySession, 0.65), 0.65);
  assert.match(opacityExpressions[0], /setWallpaperReveal/);

  const cspCommands = [];
  const cspSession = {
    async send(method, params) {
      cspCommands.push({ method, params });
      return {};
    },
  };
  assert.equal(await setStreamCspBypass(cspSession, true), true);
  assert.equal(await setStreamCspBypass(cspSession, true), true);
  assert.equal(await setStreamCspBypass(cspSession, false), false);
  assert.deepEqual(cspCommands, [
    { method: "Page.setBypassCSP", params: { enabled: true } },
    { method: "Page.setBypassCSP", params: { enabled: false } },
  ], "Scene streaming must scope CSP bypass to the active loopback stream.");

  // Exercise real loader output, including the derived artKey and stylesheet.
  const staticDirectory = path.join(temporary, "image");
  await fs.mkdir(staticDirectory);
  await fs.copyFile(path.join(windowsRoot, "assets", "blank.png"), path.join(staticDirectory, "blank.png"));
  await fs.writeFile(path.join(staticDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1, id: "image", image: "blank.png",
  }));
  for (const directory of [themeDirectory, streamThemeDirectory, staticDirectory]) {
    const file = path.join(directory, "theme.json");
    const before = await loadPayload(directory);
    const next = JSON.parse(await fs.readFile(file, "utf8"));
    next.media ??= { type: "image" };
    next.media.opacity = 0.65;
    await fs.writeFile(file, JSON.stringify(next));
    const after = await loadPayload(directory);
    assert.notEqual(before.revision, after.revision);
    assert.equal(isOpacityOnlyThemeChange(before, after), true, before.mediaType);
    assert.equal(isOpacityOnlyThemeChange(before, { ...after, styleRevision: "new-css" }), false);
    const state = { revision: before.revision, setWallpaperReveal: value => value };
    const updates = [];
    const session = {
      evaluate: async expression => {
        updates.push(expression);
        return vm.runInNewContext(expression, { window: { __CODEX_DREAM_SKIN_STATE__: state } });
      },
    };
    await applyToSession(session, after, before.revision);
    assert.equal(updates.length, 1, "No bootstrap or video transfer for a live opacity update");
    assert.equal(state.revision, after.revision);
    if (directory === staticDirectory) {
      // A navigation between the change and its delivery must get a full install.
      session.send = async () => ({});
      session.evaluate = async expression => {
        updates.push(expression);
        return expression === after.payload ? true : vm.runInNewContext(expression, { window: {} });
      };
      await applyToSession(session, after, before.revision);
      assert.equal(updates.at(-1), after.payload);
    }
    if (directory === themeDirectory) {
      const replacement = Buffer.from(videoBytes);
      replacement[100] ^= 1;
      await fs.writeFile(videoPath, replacement);
      const future = new Date(Date.now() + 5000);
      await fs.utimes(videoPath, future, future);
      assert.equal(isOpacityOnlyThemeChange(before, await loadPayload(directory)), false);
    }
  }

  const previousTheme = {
    mediaPath: videoPath,
    mediaType: "video",
    mediaMime: "video/mp4",
    mediaSize: videoBytes.length,
    theme: { id: "same", media: { type: "video", playbackRate: 1, opacity: 0.4 } },
  };
  const opacityTheme = structuredClone(previousTheme);
  opacityTheme.theme.media.opacity = 0.65;
  assert.equal(isOpacityOnlyThemeChange(previousTheme, opacityTheme), true);
  opacityTheme.theme.media.playbackRate = 1.25;
  assert.equal(isOpacityOnlyThemeChange(previousTheme, opacityTheme), false);

  const invalidDirectory = path.join(temporary, "invalid");
  await fs.mkdir(invalidDirectory);
  await fs.writeFile(path.join(invalidDirectory, "fake.mp4"), Buffer.from("not an mp4"));
  await fs.writeFile(path.join(invalidDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "invalid-video",
    image: "fake.mp4",
    media: { type: "video" },
  }));
  const rejected = await runInjector(invalidDirectory);
  assert.notEqual(rejected.code, 0);
  assert.match(rejected.stderr, /signature|container/i);

  const invalidOpacityDirectory = path.join(temporary, "invalid-opacity");
  await fs.mkdir(invalidOpacityDirectory);
  await fs.copyFile(videoPath, path.join(invalidOpacityDirectory, "loop.mp4"));
  await fs.writeFile(path.join(invalidOpacityDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1,
    id: "invalid-opacity",
    image: "loop.mp4",
    media: { type: "video", opacity: 1.1 },
  }));
  const rejectedOpacity = await runInjector(invalidOpacityDirectory);
  assert.notEqual(rejectedOpacity.code, 0);
  assert.match(rejectedOpacity.stderr, /opacity/i);

  const unsupportedSchemaDirectory = path.join(temporary, "unsupported-schema");
  await fs.mkdir(unsupportedSchemaDirectory);
  await fs.copyFile(videoPath, path.join(unsupportedSchemaDirectory, "loop.mp4"));
  await fs.writeFile(path.join(unsupportedSchemaDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 2,
    id: "unsupported-schema",
    image: "loop.mp4",
    media: { type: "video" },
  }));
  const rejectedSchema = await runInjector(unsupportedSchemaDirectory);
  assert.notEqual(rejectedSchema.code, 0);
  assert.match(rejectedSchema.stderr, /schema/i);
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("PASS: video themes stay out of bootstrap payloads and transfer in bounded CDP chunks.");
