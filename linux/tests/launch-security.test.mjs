import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const source = fileURLToPath(new URL("../scripts/linux-launch.sh", import.meta.url));
function shell(body, ...args) {
  return spawnSync("/bin/bash", ["-c",
    '. "$1"; shift; fail() { printf "%s\\n" "$*" >&2; exit 1; }; ' + body, "_", source, ...args],
  { encoding: "utf8" });
}

test("custom Electron flags cannot override the managed debugging endpoint", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-flags-test-"));
  const file = path.join(root, "flags");
  try {
    for (const flag of ["--remote-debugging-address=0.0.0.0", "--remote-debugging-port 9222", "--remote-debugging-pipe", "--disable-gpu --remote-debugging-address=0.0.0.0"]) {
      await fs.writeFile(file, flag + "\n");
      const result = shell('ELECTRON_FLAGS_PATH="$1"; electron_flags_lines', file);
      assert.notEqual(result.status, 0, flag);
    }
    await fs.writeFile(file, "# comment\n--disable-gpu-compositing\n");
    const result = shell('ELECTRON_FLAGS_PATH="$1"; electron_flags_lines', file);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /--disable-gpu-compositing/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("an official candidate does not authenticate a different installed version", () => {
  const policy = `chatgpt:
  Installed: 1.0
  Candidate: 2.0
  Version table:
     2.0 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
 *** 1.0 500
        500 https://untrusted.example/repo stable/main amd64 Packages
        100 /var/lib/dpkg/status
`;
  assert.notEqual(shell('installed_codex_origin_is_official "$1" "$2"', policy, "1.0").status, 0);
  assert.equal(shell('installed_codex_origin_is_official "$1" "$2"', policy, "2.0").status, 0);
  assert.notEqual(shell('installed_codex_origin_is_official "$1" "$2"', policy, "3.0").status, 0);
});

test("a numeric-looking installed version is not authenticated by a different official version", () => {
  const officialLine =
    "        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages";
  // awk compares raw fields NUMERICALLY when both sides look numeric
  // ("1.1" == "1.10" is true), so the official 1.1 section must not leak its
  // repository lines into an installed 1.10's section.
  const numeric = `chatgpt:
  Installed: 1.10
  Candidate: 2.0
  Version table:
     2.0 500
${officialLine}
 *** 1.10 500
        500 https://untrusted.example/repo stable/main amd64 Packages
        100 /var/lib/dpkg/status
     1.1 500
${officialLine}
`;
  assert.notEqual(shell('installed_codex_origin_is_official "$1" "$2"', numeric, "1.10").status, 0);
  // The exact-string case keeps passing.
  const exact = `chatgpt:
  Installed: 1.10
  Candidate: 1.10
  Version table:
 *** 1.10 500
${officialLine}
        100 /var/lib/dpkg/status
`;
  assert.equal(shell('installed_codex_origin_is_official "$1" "$2"', exact, "1.10").status, 0);
});

test("an installed official version the repository no longer serves is admitted when stale", () => {
  const officialLine =
    "        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages";
  // Real-machine shape: the official repository only keeps the latest
  // release, so an official install left on 26.1212.41730 after
  // 26.1215.22330 shipped shows its version only under
  // /var/lib/dpkg/status.
  const stale = `chatgpt:
  Installed: 26.1212.41730
  Candidate: 26.1215.22330
  Version table:
 *** 26.1215.22330 500
${officialLine}
 *** 26.1212.41730 100
        100 /var/lib/dpkg/status
`;
  assert.equal(shell('installed_codex_is_stale_official "$1" "$2"', stale, "26.1212.41730").status, 0);
  // Comparison must follow dpkg ordering, not string order: 26.9 < 26.10.
  const nineTen = `chatgpt:
  Installed: 26.9.100
  Candidate: 26.10.1
  Version table:
 *** 26.10.1 500
${officialLine}
 *** 26.9.100 100
        100 /var/lib/dpkg/status
`;
  assert.equal(shell('installed_codex_is_stale_official "$1" "$2"', nineTen, "26.9.100").status, 0);
  // dpkg equality semantics: "le" admits an equal version (2.0 == 2.00).
  const equal = `chatgpt:
  Installed: 2.0
  Candidate: 2.00
  Version table:
 *** 2.00 500
${officialLine}
 *** 2.0 100
        100 /var/lib/dpkg/status
`;
  assert.equal(shell('installed_codex_is_stale_official "$1" "$2"', equal, "2.0").status, 0);
});

test("the stale-official admission stays fail-closed otherwise", () => {
  const officialLine =
    "        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages";
  // A third-party repository serving the exact installed version keeps the
  // version-level verdict authoritative: same-named package, no admission.
  const thirdParty = `chatgpt:
  Installed: 1.0
  Candidate: 2.0
  Version table:
     2.0 500
${officialLine}
 *** 1.0 500
        500 https://untrusted.example/repo stable/main amd64 Packages
        100 /var/lib/dpkg/status
`;
  assert.notEqual(shell('installed_codex_is_stale_official "$1" "$2"', thirdParty, "1.0").status, 0);
  // Newer than every official-served version: reject.
  const newer = `chatgpt:
  Installed: 30.0
  Candidate: 26.1215.22330
  Version table:
 *** 26.1215.22330 500
${officialLine}
 *** 30.0 100
        100 /var/lib/dpkg/status
`;
  assert.notEqual(shell('installed_codex_is_stale_official "$1" "$2"', newer, "30.0").status, 0);
  // No official version in the policy at all: reject.
  const noOfficial = `chatgpt:
  Installed: 1.0
  Candidate: 1.0
  Version table:
 *** 1.0 100
        100 /var/lib/dpkg/status
`;
  assert.notEqual(shell('installed_codex_is_stale_official "$1" "$2"', noOfficial, "1.0").status, 0);
  // The installed version has no policy section: reject.
  const missing = `chatgpt:
  Installed: 1.0
  Candidate: 2.0
  Version table:
     2.0 500
${officialLine}
`;
  assert.notEqual(shell('installed_codex_is_stale_official "$1" "$2"', missing, "1.0").status, 0);
  // Official service of the installed version belongs to the primary gate;
  // the stale helper must never become a bypass for it.
  const served = `chatgpt:
  Installed: 1.0
  Candidate: 1.0
  Version table:
 *** 1.0 500
${officialLine}
        100 /var/lib/dpkg/status
`;
  assert.notEqual(shell('installed_codex_is_stale_official "$1" "$2"', served, "1.0").status, 0);
  // Degenerate inputs: reject.
  assert.notEqual(shell('installed_codex_is_stale_official "$1" "$2"', "", "1.0").status, 0);
  assert.notEqual(shell('installed_codex_is_stale_official "$1" "$2"', "chatgpt:", "").status, 0);
});

test("window raise is best-effort via wmctrl/xdotool and silent without them", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-raise-"));
  const mkStubTool = async (dir, name, exitCode) => {
    await fs.writeFile(path.join(dir, name),
      `#!/bin/bash\nprintf "%s\\n" "$*" >> "$RAISE_LOG"\nexit ${exitCode}\n`, { mode: 0o755 });
  };
  try {
    // wmctrl wins when both tools exist; the invocation is recorded.
    // Every case below runs with PATH pointing at its stub directory alone:
    // inheriting the host PATH would let a real wmctrl/xdotool win (msa2 has
    // wmctrl installed) and could operate on real desktop windows. Stub tool
    // directories live inside root so the shared finally cleans them up even
    // when an assertion fails mid-test.
    const bothDir = await fs.mkdtemp(path.join(root, "both-"));
    const logBoth = path.join(root, "both.log");
    await mkStubTool(bothDir, "wmctrl", 0);
    await mkStubTool(bothDir, "xdotool", 0);
    const both = shell('PATH="$1" RAISE_LOG="$2" activate_codex_window; echo "rc=$?"',
      bothDir, logBoth);
    assert.equal(both.status, 0);
    assert.match(both.stdout, /rc=0/);
    // Class match only (-x): titles containing "ChatGPT" appear on unrelated
    // windows, so a raise must never go by title.
    assert.match(await fs.readFile(logBoth, "utf8"), /^-x -a Chatgpt$/m);

    // xdotool fallback still activates, by class only (no title fallback).
    const xdoDir = await fs.mkdtemp(path.join(root, "xdo-"));
    const logXdo = path.join(root, "xdo.log");
    await mkStubTool(xdoDir, "xdotool", 0);
    const xdo = shell('PATH="$1" RAISE_LOG="$2" activate_codex_window; echo "rc=$?"',
      xdoDir, logXdo);
    assert.equal(xdo.status, 0);
    const xdoLog = await fs.readFile(logXdo, "utf8");
    assert.match(xdoLog, /search --onlyvisible --class Chatgpt windowactivate/);
    assert.doesNotMatch(xdoLog, /--name/);

    // A failing tool must never fail the launch.
    const failDir = await fs.mkdtemp(path.join(root, "fail-"));
    await mkStubTool(failDir, "wmctrl", 1);
    const failing = shell('PATH="$1" RAISE_LOG="$2" activate_codex_window; echo "rc=$?"',
      failDir, path.join(root, "fail.log"));
    assert.equal(failing.status, 0);
    assert.match(failing.stdout, /rc=0/);

    // Without any tool: reports "no raise tool" (rc 1), stays silent.
    const noneDir = await fs.mkdtemp(path.join(root, "none-"));
    const none = shell('PATH="$1" activate_codex_window; echo "rc=$?"', noneDir);
    assert.equal(none.status, 0);
    assert.match(none.stdout, /rc=1/);
    assert.doesNotMatch(none.stderr, /wmctrl|xdotool/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("CDP listener inspection rejects wildcard and mixed binds", () => {
  const local = "LISTEN 0 128 127.0.0.1:9335 0.0.0.0:*";
  const wildcard = "LISTEN 0 128 0.0.0.0:9335 0.0.0.0:*";
  assert.equal(shell('listeners_are_loopback "$1"', local).status, 0);
  assert.notEqual(shell('listeners_are_loopback "$1"', wildcard).status, 0);
  assert.notEqual(shell('listeners_are_loopback "$1"', local + "\n" + wildcard).status, 0);
  assert.notEqual(shell('listeners_are_loopback "$1"', "").status, 0);
});

test("the launcher forwards CODEX_DREAM_SKIN_USER_DATA_DIR as --user-data-dir", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-udd-"));
  const recorder = path.join(root, "record.sh");
  const argsFile = path.join(root, "args.txt");
  // The stub "app" records its argv one per line, then exits.
  await fs.writeFile(recorder, '#!/bin/bash\nprintf "%s\\n" "$@" >> "$RECORD_ARGS_FILE"\n', { mode: 0o755 });
  const profile = path.join(root, "my profile");
  // All state (logs, error log, Electron flags file) stays inside the temp
  // tree; the stub environment is exported explicitly so the nohup'd child
  // inherits it deterministically.
  const hermetic = (dir) => (
    `APP_LOG='${dir}/a.log'; APP_ERROR_LOG='${dir}/b.log'; ` +
    `ELECTRON_FLAGS_PATH='${dir}/flags.conf'; STATE_ROOT='${dir}/state'; ` +
    `START_ERROR_LOG='${dir}/state/start-error.log'; mkdir -p '${dir}/state'; ` +
    "export APP_LOG APP_ERROR_LOG ELECTRON_FLAGS_PATH STATE_ROOT START_ERROR_LOG; "
  );
  try {
    const withUdd = shell(
      hermetic(root) +
      'CODEX_EXE="$1"; export CODEX_EXE; ' +
      'CODEX_DREAM_SKIN_USER_DATA_DIR="$2"; export CODEX_DREAM_SKIN_USER_DATA_DIR; ' +
      'DISPLAY="$3"; export DISPLAY; RECORD_ARGS_FILE="$4"; export RECORD_ARGS_FILE; ' +
      'launch_codex_with_cdp 9335; sleep 0.4',
      recorder, profile, ":99", argsFile,
    );
    assert.equal(withUdd.status, 0, withUdd.stderr);
    const args = (await fs.readFile(argsFile, "utf8")).split("\n");
    assert.ok(args.includes(`--user-data-dir=${profile}`), args.join(" "));
    assert.ok(args.includes("--remote-debugging-address=127.0.0.1"), args.join(" "));
    assert.ok(args.includes("--remote-debugging-port=9335"), args.join(" "));
    assert.ok(!args.some((arg) => arg.startsWith("--user-data-dir=") && arg !== `--user-data-dir=${profile}`));

    // Without the variable the flag must not appear at all.
    await fs.rm(argsFile, { force: true });
    const withoutUdd = shell(
      hermetic(root) +
      'unset CODEX_DREAM_SKIN_USER_DATA_DIR; ' +
      'CODEX_EXE="$1"; export CODEX_EXE; DISPLAY="$2"; export DISPLAY; ' +
      'RECORD_ARGS_FILE="$3"; export RECORD_ARGS_FILE; ' +
      'launch_codex_with_cdp 9335; sleep 0.4',
      recorder, ":99", argsFile,
    );
    assert.equal(withoutUdd.status, 0, withoutUdd.stderr);
    const plainArgs = (await fs.readFile(argsFile, "utf8")).split("\n");
    assert.ok(!plainArgs.some((arg) => arg.startsWith("--user-data-dir=")), plainArgs.join(" "));

    // A newline in the profile directory is rejected before launch.
    const bad = shell(
      hermetic(root) +
      'CODEX_EXE="$1"; export CODEX_EXE; ' +
      'CODEX_DREAM_SKIN_USER_DATA_DIR=$\'bad\\nprofile\'; export CODEX_DREAM_SKIN_USER_DATA_DIR; ' +
      'DISPLAY=":99"; export DISPLAY; launch_codex_with_cdp 9335',
      recorder,
    );
    assert.notEqual(bad.status, 0);

    // The plain restart path (restore --restart-codex) must forward the same
    // profile arguments: with the variable the args carry --user-data-dir,
    // without it they do not, and the CDP flags stay absent either way.
    await fs.rm(argsFile, { force: true });
    const normalUdd = shell(
      hermetic(root) +
      'CODEX_EXE="$1"; export CODEX_EXE; ' +
      'CODEX_DREAM_SKIN_USER_DATA_DIR="$2"; export CODEX_DREAM_SKIN_USER_DATA_DIR; ' +
      'DISPLAY="$3"; export DISPLAY; RECORD_ARGS_FILE="$4"; export RECORD_ARGS_FILE; ' +
      'launch_codex_normally; sleep 0.4',
      recorder, profile, ":99", argsFile,
    );
    assert.equal(normalUdd.status, 0, normalUdd.stderr);
    let normalArgs = (await fs.readFile(argsFile, "utf8")).split("\n");
    assert.ok(normalArgs.includes(`--user-data-dir=${profile}`), normalArgs.join(" "));
    assert.ok(!normalArgs.some((arg) => arg.startsWith("--remote-debugging")), normalArgs.join(" "));

    await fs.rm(argsFile, { force: true });
    const normalPlain = shell(
      hermetic(root) +
      'unset CODEX_DREAM_SKIN_USER_DATA_DIR; ' +
      'CODEX_EXE="$1"; export CODEX_EXE; DISPLAY="$2"; export DISPLAY; ' +
      'RECORD_ARGS_FILE="$3"; export RECORD_ARGS_FILE; ' +
      'launch_codex_normally; sleep 0.4',
      recorder, ":99", argsFile,
    );
    assert.equal(normalPlain.status, 0, normalPlain.stderr);
    normalArgs = (await fs.readFile(argsFile, "utf8")).split("\n");
    assert.ok(!normalArgs.some((arg) => arg.startsWith("--user-data-dir=")), normalArgs.join(" "));

    // The newline rejection covers the plain path too.
    const badNormal = shell(
      hermetic(root) +
      'CODEX_EXE="$1"; export CODEX_EXE; ' +
      "CODEX_DREAM_SKIN_USER_DATA_DIR=$'bad\\nprofile'; export CODEX_DREAM_SKIN_USER_DATA_DIR; " +
      'DISPLAY=":99"; export DISPLAY; launch_codex_normally',
      recorder,
    );
    assert.notEqual(badNormal.status, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("launching without any display server fails fast with a clear error", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-display-"));
  const recorder = path.join(root, "record.sh");
  await fs.writeFile(recorder, '#!/bin/bash\nprintf "%s\\n" "$@" >> "$RECORD_ARGS_FILE"\n', { mode: 0o755 });
  const hermetic = (dir) => (
    `APP_LOG='${dir}/a.log'; APP_ERROR_LOG='${dir}/b.log'; ` +
    `ELECTRON_FLAGS_PATH='${dir}/flags.conf'; STATE_ROOT='${dir}/state'; ` +
    `START_ERROR_LOG='${dir}/state/start-error.log'; mkdir -p '${dir}/state'; ` +
    "export APP_LOG APP_ERROR_LOG ELECTRON_FLAGS_PATH STATE_ROOT START_ERROR_LOG; "
  );
  try {
    // No DISPLAY, no WAYLAND_DISPLAY, X11 session default: fail closed.
    const x11 = shell(
      hermetic(root) +
      'unset DISPLAY WAYLAND_DISPLAY XDG_SESSION_TYPE; ' +
      'CODEX_EXE="$1"; export CODEX_EXE; launch_codex_with_cdp 9335',
      recorder,
    );
    assert.notEqual(x11.status, 0);
    assert.match(x11.stderr, /DISPLAY/);
    // Wayland session with neither socket nor X11 fallback: fail closed.
    const wayland = shell(
      hermetic(root) +
      'unset DISPLAY WAYLAND_DISPLAY; XDG_SESSION_TYPE=wayland; export XDG_SESSION_TYPE; ' +
      'CODEX_EXE="$1"; export CODEX_EXE; launch_codex_with_cdp 9335',
      recorder,
    );
    assert.notEqual(wayland.status, 0);
    assert.match(wayland.stderr, /WAYLAND_DISPLAY|DISPLAY/);
    // Plain launches (restore --restart-codex) enforce the same rule.
    const normal = shell(
      hermetic(root) +
      'unset DISPLAY WAYLAND_DISPLAY; ' +
      'CODEX_EXE="$1"; export CODEX_EXE; launch_codex_normally',
      recorder,
    );
    assert.notEqual(normal.status, 0);
    // A Wayland socket alone is enough: the stub app must have launched.
    const waylandArgsFile = path.join(root, "wayland-args.txt");
    const waylandOk = shell(
      hermetic(root) +
      'unset DISPLAY; XDG_SESSION_TYPE=wayland; export XDG_SESSION_TYPE; ' +
      'WAYLAND_DISPLAY=wayland-0; export WAYLAND_DISPLAY; ' +
      'CODEX_EXE="$1"; export CODEX_EXE; RECORD_ARGS_FILE="$2"; export RECORD_ARGS_FILE; ' +
      'launch_codex_with_cdp 9335; sleep 0.4',
      recorder, waylandArgsFile,
    );
    assert.equal(waylandOk.status, 0, waylandOk.stderr);
    const waylandArgs = (await fs.readFile(waylandArgsFile, "utf8")).split("\n");
    assert.ok(waylandArgs.includes("--ozone-platform=wayland"), waylandArgs.join(" "));
    assert.ok(waylandArgs.includes("--enable-wayland-ime"), waylandArgs.join(" "));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
