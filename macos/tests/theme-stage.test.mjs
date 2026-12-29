import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const macosRoot = path.resolve(here, "..");
const stageScript = path.join(macosRoot, "scripts", "stage-theme.mjs");
const fixtureAsset = path.join(macosRoot, "assets", "portal-hero.png");
const tempRoot = await fs.mkdtemp(path.join("/tmp", "codex-dream-skin-stage-"));

function runStage(...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [stageScript, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `stage-theme exited with ${code}`));
    });
  });
}

try {
  const source = path.join(tempRoot, "themes", "preset-race");
  const stage = path.join(tempRoot, "stage");
  await fs.mkdir(source, { recursive: true });
  await fs.mkdir(stage);
  await fs.copyFile(fixtureAsset, path.join(source, "background-a.png"));
  await fs.writeFile(
    path.join(source, "theme.json"),
    `${JSON.stringify({ schemaVersion: 1, id: "preset-race", name: "A", image: "background-a.png" })}\n`,
  );

  const stagedIdentity = JSON.parse(await runStage(source, stage));
  assert.equal(stagedIdentity.image, "background-a.png");
  assert.match(stagedIdentity.contentFingerprint, /^[0-9a-f]{64}$/);
  const stagedConfig = JSON.parse(await fs.readFile(path.join(stage, "theme.json"), "utf8"));
  assert.equal(stagedConfig.image, "background-a.png");
  const stagedBeforeMutation = await fs.readFile(path.join(stage, "background-a.png"));

  // A source edit after staging must not change the pair that is about to be
  // published. This is the regression for switch-theme's old copy-after-
  // validation TOCTOU window.
  await fs.copyFile(fixtureAsset, path.join(source, "background-b.png"));
  await fs.writeFile(
    path.join(source, "theme.json"),
    `${JSON.stringify({ schemaVersion: 1, id: "preset-race", name: "B", image: "background-b.png" })}\n`,
  );
  await fs.writeFile(path.join(source, "background-a.png"), Buffer.from("changed-after-stage"));
  assert.deepEqual(await fs.readFile(path.join(stage, "background-a.png")), stagedBeforeMutation);
  assert.equal(JSON.parse(await fs.readFile(path.join(stage, "theme.json"), "utf8")).name, "A");

  const secondStage = path.join(tempRoot, "stage-second");
  await fs.mkdir(secondStage);
  const secondIdentity = JSON.parse(await runStage(stage, secondStage));
  assert.equal(secondIdentity.contentFingerprint, stagedIdentity.contentFingerprint);
  await fs.writeFile(
    path.join(stage, "theme.css"),
    '[data-ds-part="root"] { color: var(--ds-theme-color-text); }\n',
  );
  const cssStage = path.join(tempRoot, "stage-css");
  await fs.mkdir(cssStage);
  const cssIdentity = JSON.parse(await runStage(stage, cssStage));
  assert.notEqual(cssIdentity.contentFingerprint, stagedIdentity.contentFingerprint);

  const active = path.join(tempRoot, "active");
  await runStage("--publish", cssStage, active, "background-a.png");
  await fs.writeFile(path.join(active, "keep.txt"), "unrelated");
  const activeInode = (await fs.stat(active)).ino;
  const oldConfig = await fs.readFile(path.join(active, "theme.json"));
  const oldCss = await fs.readFile(path.join(active, "theme.css"));

  // Force the final metadata rename to fail after replacing the image and
  // retiring CSS, then check that both old files were restored.
  const incomplete = path.join(tempRoot, "incomplete");
  await fs.mkdir(incomplete);
  await fs.writeFile(path.join(incomplete, "background-a.png"), "replacement image");
  await assert.rejects(runStage("--publish", incomplete, active, "background-a.png"), /ENOENT/);
  assert.deepEqual(await fs.readFile(path.join(active, "theme.json")), oldConfig);
  assert.deepEqual(await fs.readFile(path.join(active, "theme.css")), oldCss);
  assert.deepEqual(await fs.readFile(path.join(active, "background-a.png")), stagedBeforeMutation);

  await runStage("--publish", secondStage, active, "background-a.png");
  await assert.rejects(fs.access(path.join(active, "theme.css")), { code: "ENOENT" });
  assert.equal((await fs.stat(active)).ino, activeInode, "publisher must preserve the watched directory");
  assert.deepEqual(await fs.readFile(path.join(active, "background-a.png")), stagedBeforeMutation);

  assert.equal(await fs.readFile(path.join(active, "keep.txt"), "utf8"), "unrelated");

  const outside = path.join(tempRoot, "outside.png");
  await fs.copyFile(fixtureAsset, outside);
  const traversal = path.join(tempRoot, "traversal");
  await fs.mkdir(traversal);
  await fs.writeFile(
    path.join(traversal, "theme.json"),
    `${JSON.stringify({ schemaVersion: 1, id: "bad", image: "../outside.png" })}\n`,
  );
  const traversalStage = path.join(tempRoot, "traversal-stage");
  await fs.mkdir(traversalStage);
  await assert.rejects(runStage(traversal, traversalStage), /inside its theme directory/);

  const symlink = path.join(tempRoot, "symlink");
  await fs.mkdir(symlink);
  await fs.symlink(outside, path.join(symlink, "background.png"));
  await fs.writeFile(
    path.join(symlink, "theme.json"),
    `${JSON.stringify({ schemaVersion: 1, id: "bad-link", image: "background.png" })}\n`,
  );
  const symlinkStage = path.join(tempRoot, "symlink-stage");
  await fs.mkdir(symlinkStage);
  await assert.rejects(runStage(symlink, symlinkStage), /symbolic link/);

  console.log("PASS: theme staging snapshots a matched pair and binds it to a stable content fingerprint.");
} finally {
  await fs.rm(tempRoot, { recursive: true, force: true });
}
