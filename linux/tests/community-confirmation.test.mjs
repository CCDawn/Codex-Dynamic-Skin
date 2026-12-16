import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const helper = fileURLToPath(new URL("../scripts/confirm-community-linux.sh", import.meta.url));

test("browser theme requests require local consent and fail closed without a dialog", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-consent-"));
  const run = (stdin = "") => spawnSync("/bin/bash", ["-c",
    '. "$1"; confirm_community_theme "$2" "$3"', "_", helper, "中文 <b>theme</b>", "1.0.0"], {
    env: { ...process.env, PATH: root }, encoding: "utf8", input: stdin,
  });
  try {
    const missing = run();
    assert.equal(missing.status, 1);
    // Fail closed with the localized "unconfirmed" copy (no terminal and no
    // zenity: nothing was confirmed, so nothing is applied).
    assert.match(missing.stderr, /unconfirmed|未确认/);
    const dialog = path.join(root, "zenity");
    await fs.writeFile(dialog, '#!/bin/bash\nprintf "%s\\n" "$@"\nexit 1\n', { mode: 0o700 });
    const rejected = run();
    assert.equal(rejected.status, 1);
    assert.match(rejected.stdout, /--default-cancel/);
    assert.match(rejected.stdout, /--no-markup/);
    // Explicit cancel (zenity rc 1) stays a silent, clean rejection.
    assert.doesNotMatch(rejected.stderr, /unconfirmed|未确认/);
    await fs.writeFile(dialog, '#!/bin/bash\nexit 0\n', { mode: 0o700 });
    assert.equal(run().status, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a zenity failure (no display server) fails closed with a clear reason", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-consent-err-"));
  const run = () => spawnSync("/bin/bash", ["-c",
    '. "$1"; confirm_community_theme "theme" "1.0.0"', "_", helper], {
    env: { ...process.env, PATH: root }, encoding: "utf8", input: "",
  });
  try {
    const dialog = path.join(root, "zenity");
    // rc > 1 means the dialog could not be shown (e.g. SSH without a
    // display); that must never be reported as a plain "cancel".
    await fs.writeFile(dialog, '#!/bin/bash\nexit 255\n', { mode: 0o700 });
    const failed = run();
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /unconfirmed|未确认/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// The interactive terminal branch ([ -t 0 ] prompt with y/N) is unchanged;
// automated runs cannot allocate a terminal here, and the fail-closed plus
// zenity paths above cover the contract that matters: no dialog tool and no
// terminal means the theme is never applied without local consent.
