import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const windowsRoot = fileURLToPath(new URL("../", import.meta.url));
const managerScript = path.join(windowsRoot, "scripts", "manager-command.ps1");
const blankImage = path.join(windowsRoot, "assets", "blank.png");
const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-saved-scene-")));
const state = path.join(temporary, "CodexDreamSkin");
const activeDirectory = path.join(state, "active-theme");
const activeTheme = path.join(activeDirectory, "theme.json");
const savedDirectory = (id) => path.join(state, "themes", id);
const preferences = path.join(state, "theme-preferences.json");
const project = path.join(temporary, "steamapps", "workshop", "content", "431960", "123456789");
const scene = path.join(project, "scene.pkg");
const readJson = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const writeJson = (file, value) => fs.writeFile(file, JSON.stringify(value));
const execute = (action, ...args) => run(process.argv[2] ?? "powershell.exe", [
  "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", managerScript, "-StateRoot", state,
  "-Action", action, ...args,
], { env: { ...process.env, LOCALAPPDATA: temporary }, timeout: 30_000 });
const command = async (...args) => JSON.parse((await execute(...args)).stdout);
const sceneArguments = (streamUrl) => ["-Path", scene, "-StreamUrl", streamUrl];
const requests = [];
const server = http.createServer((request, response) => {
  requests.push(request.url);
  if (request.url.includes("dead-stream")) {
    response.writeHead(503);
    response.end();
    return;
  }
  response.writeHead(200, { "Content-Type": "video/mp4" });
  response.end(Buffer.from([0, 0, 0, 12, 0x61, 0x76, 0x63, 0x43, 1, 0x64, 0, 0x28]));
});

try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = (token) => `http://127.0.0.1:${server.address().port}/${token}/stream.mp4`;
  const originalUrl = url("original-stream-0001");
  const replacementUrl = url("replacement-stream-0002");
  const refreshedUrl = url("refreshed-stream-0003");
  await fs.mkdir(project, { recursive: true });
  await writeJson(path.join(project, "project.json"), { type: "scene", title: "Workshop scene" });
  await fs.writeFile(scene, "test scene package");
  await fs.copyFile(blankImage, path.join(project, "preview.png"));

  const original = await command("UseSceneStream", ...sceneArguments(originalUrl));
  assert.equal(original.mediaType, "scene");
  await command("SetReveal", "-Percent", "37");
  const activeCss = path.join(activeDirectory, "theme.css");
  const css = '[data-ds-part="root"] { color: var(--ds-theme-color-text); }\n';
  await fs.writeFile(activeCss, css);
  const originalTheme = await readJson(activeTheme);
  originalTheme.art.focusX = 0.25;
  originalTheme.media.playbackRate = 0.9;
  await writeJson(activeTheme, originalTheme);

  const saved = await command("SaveTheme", "-Name", "Saved scene");
  const savedFile = path.join(savedDirectory(saved.themeId), "theme.json");
  const savedTheme = await readJson(savedFile);
  assert.equal(saved.mediaType, "scene");
  assert.equal(savedTheme.media.scenePath, scene);
  assert.equal(savedTheme.media.streamUrl, undefined);
  assert.equal(savedTheme.media.codec, undefined);
  const savedPreferences = {
    schemaVersion: 1,
    themes: { [saved.themeId]: { transparency: 72 }, unrelated: { transparency: 25 } },
  };
  await writeJson(preferences, savedPreferences);
  assert.ok((await command("ListThemes")).themes.some(({ id, mediaType }) =>
    id === saved.themeId && mediaType === "scene"));

  const staticTheme = await command("SetWallpaper", "-Path", blankImage);
  assert.equal(staticTheme.mediaType, "image");
  await fs.unlink(staticTheme.mediaPath);
  assert.equal((await command("ResolveScene")).scenePath, null);
  await fs.copyFile(blankImage, staticTheme.mediaPath);
  const priorState = await fs.readFile(activeTheme, "utf8");
  assert.equal((await command("ResolveScene", "-ThemeId", saved.themeId)).scenePath, scene);
  await assert.rejects(execute("UseTheme", "-ThemeId", saved.themeId), /wallpaper manager/i);
  await assert.rejects(execute("UseTheme", "-ThemeId", saved.themeId,
    ...sceneArguments(url("dead-stream-0004"))), /unavailable|503/i);
  assert.equal(await fs.readFile(activeTheme, "utf8"), priorState);

  const reapplied = await command("UseTheme", "-ThemeId", saved.themeId, ...sceneArguments(replacementUrl));
  const current = await readJson(activeTheme);
  assert.equal(reapplied.themeId, saved.themeId);
  assert.equal(reapplied.name, "Saved scene");
  assert.equal(reapplied.mediaType, "scene");
  assert.equal(reapplied.reveal, 0.37);
  assert.equal(current.media.streamUrl, replacementUrl);
  assert.equal(current.media.playbackRate, 0.9);
  assert.equal(current.art.focusX, 0.25);
  assert.equal(await fs.readFile(activeCss, "utf8"), css);
  assert.deepEqual(await readJson(preferences), savedPreferences);
  assert.deepEqual(await fs.readFile(path.join(activeDirectory, current.image)),
    await fs.readFile(path.join(savedDirectory(saved.themeId), savedTheme.image)));

  assert.equal((await command("ResolveScene")).scenePath, scene);
  await command("UseSceneStream", "-RefreshActiveScene", ...sceneArguments(refreshedUrl));
  assert.equal((await readJson(activeTheme)).media.streamUrl, refreshedUrl);
  assert.equal((await readJson(activeTheme)).id, saved.themeId);

  const legacyId = "old-saved-scene";
  await fs.mkdir(savedDirectory(legacyId));
  await fs.copyFile(blankImage, path.join(savedDirectory(legacyId), savedTheme.image));
  const legacyTheme = {
    ...savedTheme,
    id: legacyId,
    media: { ...savedTheme.media, streamUrl: originalUrl, codec: "avc1.42001f" },
  };
  delete legacyTheme.media.source;
  const legacyFile = path.join(savedDirectory(legacyId), "theme.json");
  await writeJson(legacyFile, legacyTheme);
  await command("UseTheme", "-ThemeId", legacyId, ...sceneArguments(replacementUrl));
  assert.equal((await readJson(activeTheme)).media.streamUrl, replacementUrl);
  assert.equal(requests.filter((request) => request.includes("original-stream")).length, 1);

  const referenceId = "legacy-workshop-reference";
  await fs.mkdir(savedDirectory(referenceId));
  await writeJson(path.join(savedDirectory(referenceId), "theme.json"), {
    ...savedTheme,
    id: referenceId,
    image: "scene.pkg",
    media: {
      type: "video",
      source: "wallpaper-engine-local",
      workshopId: path.basename(project),
      workshopRoot: path.dirname(project),
      relativePath: "scene.pkg",
      opacity: 0.4,
    },
  });
  assert.equal((await command("ResolveScene", "-ThemeId", referenceId)).scenePath, scene);
  const reference = await command("UseTheme", "-ThemeId", referenceId, ...sceneArguments(refreshedUrl));
  assert.equal(reference.themeId, referenceId);
  assert.equal(reference.mediaType, "scene");
  assert.equal(reference.reveal, 0.4);

  const previouslyApplied = await fs.readFile(activeTheme, "utf8");
  legacyTheme.media.workshopId = "999999999";
  await writeJson(legacyFile, legacyTheme);
  await assert.rejects(execute("ResolveScene", "-ThemeId", legacyId), /Workshop ID/i);
  await assert.rejects(execute("UseTheme", "-ThemeId", legacyId, ...sceneArguments(replacementUrl)), /Workshop ID/i);
  const redirectedProject = path.join(path.dirname(project), "222222222");
  await fs.symlink(project, redirectedProject, "junction");
  legacyTheme.media.workshopId = path.basename(redirectedProject);
  legacyTheme.media.scenePath = path.join(redirectedProject, "scene.pkg");
  await writeJson(legacyFile, legacyTheme);
  await assert.rejects(execute("ResolveScene", "-ThemeId", legacyId), /junction|symbolic link/i);
  await fs.rename(scene, path.join(project, "missing.pkg"));
  await assert.rejects(execute("ResolveScene", "-ThemeId", saved.themeId), /scene\.pkg/i);
  assert.equal(await fs.readFile(activeTheme, "utf8"), previouslyApplied);
  console.log("PASS saved Scene round-trip, active refresh, legacy stream URL, and failed source/stream preservation");
} finally {
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  await fs.rm(temporary, { recursive: true, force: true });
}
