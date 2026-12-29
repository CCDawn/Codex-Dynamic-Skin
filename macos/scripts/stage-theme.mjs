// Shared source in runtime/stage-theme.mjs. Regenerate platform copies with tools/sync-runtime-assets.mjs.
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { decodeAndValidateSafeCss } from "../assets/safe-css-validator.mjs";
import { runtimeThemeContentFingerprint } from "./theme-content-fingerprint.mjs";

const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_CSS_BYTES = 256 * 1024;
const OPEN_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

function assertContained(rootPath, candidatePath, label) {
  const relative = path.relative(rootPath, candidatePath);
  if (
    relative === ""
    || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`))
  ) return;
  throw new Error(`${label} must stay inside its theme directory`);
}

function sameStat(left, right) {
  return left.isFile() && right.isFile()
    && left.dev === right.dev
    && left.ino === right.ino
    && left.size === right.size
    && left.mtimeMs === right.mtimeMs
    && left.ctimeMs === right.ctimeMs;
}

async function readStableFile(filePath, label, maxBytes) {
  let handle;
  try {
    handle = await fs.open(filePath, OPEN_FLAGS);
  } catch (error) {
    if (error.code === "ELOOP") throw new Error(`${label} must not be a symbolic link`);
    throw error;
  }
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new Error(`${label} must be a regular file`);
    if (before.size > maxBytes) throw new Error(`${label} is larger than ${maxBytes} bytes`);
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!sameStat(before, after)) {
      throw new Error(`${label} changed while it was being staged`);
    }
    if (bytes.length > maxBytes) throw new Error(`${label} is larger than ${maxBytes} bytes`);
    return { bytes, stat: after };
  } finally {
    await handle.close();
  }
}

async function readOptionalStableFile(filePath, label, maxBytes) {
  try {
    return await readStableFile(filePath, label, maxBytes);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function decodeJson(bytes, label) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\0")) throw new Error(`${label} contains NUL characters`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} is not valid JSON`);
  }
}

async function writeExclusive(filePath, bytes) {
  const temporary = `${filePath}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
    await fs.rename(temporary, filePath);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

async function stageTheme(sourceDirArg, stageDirArg) {
  const sourceRoot = await fs.realpath(sourceDirArg);
  const sourceStat = await fs.stat(sourceRoot);
  if (!sourceStat.isDirectory()) throw new Error("Theme source must be a directory");

  const configPath = path.join(sourceRoot, "theme.json");
  const config = await readStableFile(configPath, "Theme config", MAX_CONFIG_BYTES);
  const theme = decodeJson(config.bytes, "Theme config");
  if (theme?.schemaVersion !== 1 || typeof theme.image !== "string" || !theme.image) {
    throw new Error("Theme config has an unsupported schema or image field");
  }
  if (path.basename(theme.image) !== theme.image) {
    throw new Error("Theme image must stay inside its theme directory");
  }
  if (theme.image === "theme.json") {
    throw new Error("Theme image must not replace theme.json");
  }
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(theme.image)) {
    throw new Error("Theme image contains control characters");
  }

  const imagePath = path.resolve(sourceRoot, theme.image);
  assertContained(sourceRoot, imagePath, "Theme image");
  const [image, safeCss] = await Promise.all([
    readStableFile(imagePath, "Theme image", MAX_IMAGE_BYTES),
    readOptionalStableFile(path.join(sourceRoot, "theme.css"), "Theme Safe CSS", MAX_CSS_BYTES),
  ]);
  if (image.bytes.length < 1) throw new Error("Theme image is empty");
  if (safeCss) decodeAndValidateSafeCss(safeCss.bytes);

  const stageRoot = await fs.realpath(stageDirArg);
  const stageStat = await fs.stat(stageRoot);
  if (!stageStat.isDirectory()) throw new Error("Theme stage must be a directory");
  assertContained(stageRoot, path.join(stageRoot, "theme.json"), "Staged theme config");
  assertContained(stageRoot, path.join(stageRoot, theme.image), "Staged theme image");

  // Write the snapshot from the already-open, stable descriptors so source
  // edits cannot change the files that the caller validates and publishes.
  await writeExclusive(path.join(stageRoot, theme.image), image.bytes);
  if (safeCss) await writeExclusive(path.join(stageRoot, "theme.css"), safeCss.bytes);
  await writeExclusive(path.join(stageRoot, "theme.json"), config.bytes);
  process.stdout.write(JSON.stringify({
    image: theme.image,
    contentFingerprint: runtimeThemeContentFingerprint(theme, image.bytes, safeCss?.bytes ?? null),
  }));
}

async function statRegularFile(filePath) {
  const stat = await fs.lstat(filePath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (stat && !stat.isFile()) throw new Error("Theme publication requires regular files.");
  return stat;
}

async function publishTheme(stageRoot, activeRoot, image) {
  if (path.basename(image) !== image || !/\.(png|jpe?g|webp)$/i.test(image)) {
    throw new Error("Theme publication requires an image filename.");
  }
  await fs.mkdir(activeRoot, { mode: 0o700 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  if (!(await fs.lstat(activeRoot)).isDirectory()) {
    throw new Error("Theme publication requires a regular active directory.");
  }

  // Keep the directory inode stable for renderer watchers. Back up files
  // that can change before theme.json commits the validated snapshot.
  const active = (name) => path.join(activeRoot, name);
  const staged = (name) => path.join(stageRoot, name);
  const css = "theme.css";
  const config = "theme.json";
  // Only the old theme's registered image belongs to this transaction.
  // Preserve unrelated files if someone has put them in the active directory.
  const oldConfig = await statRegularFile(active(config));
  let oldName;
  if (oldConfig && oldConfig.size <= MAX_CONFIG_BYTES) {
    try {
      const { bytes } = await readStableFile(active(config), "Previous theme", MAX_CONFIG_BYTES);
      oldName = JSON.parse(bytes.toString("utf8")).image;
    } catch { /* A malformed old theme can be replaced, but not used for cleanup. */ }
  }
  await statRegularFile(staged(image));
  await statRegularFile(staged(config));
  const [oldImage, oldCss, newCss] = await Promise.all([
    statRegularFile(active(image)),
    statRegularFile(active(css)),
    statRegularFile(staged(css)),
  ]);
  const backup = await fs.mkdtemp(path.join(path.dirname(activeRoot), ".theme-publish-backup."));
  const saved = (name) => path.join(backup, name);
  let changedImage = false;
  let changedCss = false;
  let rollbackIncomplete = false;
  try {
    if (oldImage) await fs.link(active(image), saved(image));
    if (oldCss && newCss) await fs.link(active(css), saved(css));
    if (newCss) {
      await fs.rename(staged(css), active(css));
      changedCss = true;
    } else if (oldCss) {
      await fs.rename(active(css), saved(css));
      changedCss = true;
    }
    await fs.rename(staged(image), active(image));
    changedImage = true;
    await fs.rename(staged(config), active(config));
  } catch (error) {
    const restore = (name, exists) => exists
      ? fs.rename(saved(name), active(name))
      : fs.unlink(active(name));
    const results = await Promise.allSettled([
      changedImage && restore(image, oldImage),
      changedCss && restore(css, oldCss),
    ]);
    rollbackIncomplete = results.some((result) => result.status === "rejected");
    if (rollbackIncomplete) {
      throw new Error("Theme publication failed and rollback was incomplete; recovery files were retained.");
    }
    throw error;
  } finally {
    if (!rollbackIncomplete) {
      await fs.rm(backup, { recursive: true, force: true }).catch(() => {
        console.error("Could not remove the temporary theme publication backup.");
      });
    }
  }

  if (typeof oldName === "string" && oldName !== image &&
      path.basename(oldName) === oldName && /\.(png|jpe?g|webp)$/i.test(oldName)) {
    try {
      const old = await statRegularFile(active(oldName));
      const current = await fs.lstat(active(image));
      // On a case-insensitive volume two spellings may refer to the same file.
      if (old && (old.dev !== current.dev || old.ino !== current.ino)) await fs.unlink(active(oldName));
    } catch {
      console.error("Theme published, but its previous background could not be removed.");
    }
  }
}

const [first, second, third, fourth] = process.argv.slice(2);
if (first === "--publish" && second && third && fourth) {
  await publishTheme(second, third, fourth);
} else if (first && second && !third) {
  await stageTheme(first, second);
} else {
  throw new Error("Usage: stage-theme.mjs <source-dir> <stage-dir> | --publish <stage-dir> <active-dir> <image>");
}
