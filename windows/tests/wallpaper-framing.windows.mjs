import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const managerScript = fileURLToPath(new URL("../scripts/manager-command.ps1", import.meta.url));
const blankImage = fileURLToPath(new URL("../assets/blank.png", import.meta.url));
const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-wallpaper-framing-")));
const state = path.join(temporary, "CodexDreamSkin");
const activeFile = path.join(state, "active-theme", "theme.json");
const image = path.join(temporary, "第一张壁纸.png");
const otherImage = path.join(temporary, "other image.png");
const video = path.join(temporary, "loop clip.mp4");
const executable = process.argv[2] ?? "powershell.exe";
const execute = (action, ...args) => run(executable, [
  "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", managerScript,
  "-StateRoot", state, "-Action", action, ...args,
], { env: { ...process.env, LOCALAPPDATA: temporary }, timeout: 40_000 });
const command = async (...args) => JSON.parse((await execute(...args)).stdout);
const readJson = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const active = () => readJson(activeFile);
const preference = async (item) => (await command("GetFraming", "-Path", item)).wallpaperFraming;
const crop = ["-FramingMode", "cover", "-FramingZoom", "2.25", "-FramingX", "0.15", "-FramingY", "0.83"];
const firstFrame = { mode: "cover", zoom: 2.25, x: 0.15, y: 0.83 };
const contain = ["-FramingMode", "contain", "-FramingZoom", "2", "-FramingX", "0", "-FramingY", "1"];
const contained = { mode: "contain", zoom: 1, x: 0.5, y: 0.5 };
const defaultFrame = { mode: "cover", zoom: 1, x: 0.5, y: 0.5 };

try {
  await fs.copyFile(blankImage, image);
  await fs.copyFile(blankImage, otherImage);
  await fs.writeFile(video, Buffer.from([0, 0, 0, 12, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]));

  assert.equal(await preference(image), null);
  await assert.rejects(fs.stat(state), { code: "ENOENT" });

  assert.deepEqual((await command("SetWallpaper", "-Path", image, ...crop)).wallpaperFraming, firstFrame);
  const first = await active();
  assert.deepEqual(first.wallpaperFraming, firstFrame);
  const afterFirst = await fs.readFile(activeFile, "utf8");
  assert.equal(await preference(otherImage), null);
  assert.equal(await fs.readFile(activeFile, "utf8"), afterFirst);

  await command("SetReveal", "-Percent", "37");
  assert.equal((await active()).media.opacity, 0.37);
  assert.deepEqual((await active()).wallpaperFraming, firstFrame);
  await assert.rejects(execute("SetWallpaper", "-Path", path.join(temporary, "missing.png"), ...contain));
  assert.deepEqual((await active()).wallpaperFraming, firstFrame);

  const saved = await command("SaveTheme", "-Name", "Saved picture");
  const savedFile = path.join(state, "themes", saved.themeId, "theme.json");
  const initialSavedText = await fs.readFile(savedFile, "utf8");
  assert.deepEqual(JSON.parse(initialSavedText).wallpaperFraming, firstFrame);
  assert.equal(JSON.parse(initialSavedText).wallpaperFramingIdentity, undefined);

  await command("SetWallpaper", "-Path", otherImage);
  assert.deepEqual((await active()).wallpaperFraming, defaultFrame);
  assert.equal((await active()).media.opacity, 0.37);
  assert.deepEqual(await preference(image), firstFrame);

  await command("SetWallpaper", "-Path", video, ...contain);
  assert.deepEqual((await active()).wallpaperFraming, contained);
  assert.equal((await active()).media.type, "video");

  await command("SetWallpaper", "-Path", image.toUpperCase());
  assert.notEqual((await active()).image, first.image);
  assert.deepEqual((await active()).wallpaperFraming, firstFrame);
  assert.deepEqual(await preference(video), contained);

  assert.deepEqual((await command("GetFraming", "-ThemeId", saved.themeId)).wallpaperFraming, firstFrame);
  await command("UseTheme", "-ThemeId", saved.themeId, ...contain);
  assert.deepEqual((await active()).wallpaperFraming, contained);
  assert.equal((await active()).media.opacity, 0.37);
  assert.equal(await fs.readFile(savedFile, "utf8"), initialSavedText);
  await command("SetWallpaper", "-Path", image);
  assert.deepEqual((await active()).wallpaperFraming, firstFrame);
  assert.deepEqual((await command("GetFraming", "-ThemeId", saved.themeId)).wallpaperFraming, contained);
  await command("UseTheme", "-ThemeId", saved.themeId);
  assert.deepEqual((await active()).wallpaperFraming, contained);

  const legacyId = "legacy-art-focus";
  const legacyDirectory = path.join(state, "themes", legacyId);
  await fs.mkdir(legacyDirectory);
  await fs.copyFile(image, path.join(legacyDirectory, "art.png"));
  await fs.writeFile(path.join(legacyDirectory, "theme.json"), JSON.stringify({
    schemaVersion: 1, id: legacyId, name: "Legacy focus", image: "art.png", art: { focusX: 0.2 },
  }));
  assert.deepEqual((await command("GetFraming", "-ThemeId", legacyId)).wallpaperFraming, {
    mode: "cover", zoom: 1, x: 0.2, y: 0.5,
  });
  await command("UseTheme", "-ThemeId", legacyId);
  assert.equal((await active()).wallpaperFraming, undefined);
  assert.equal((await active()).art.focusX, 0.2);

  console.log("Wallpaper framing tests passed for images, video, saved themes, and the previous theme format.");
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
