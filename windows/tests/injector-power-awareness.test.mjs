import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { gunzipSync } from "node:zlib";
import {
  POWER_MONITOR_SCRIPT,
  createPowerMonitor,
  createPowerStateFilter,
  normalizePowerState,
  notifyPowerSessions,
  parsePowerMonitorLine,
  powerEventExpression,
  powerMonitorArguments,
  resolvePowerEventDetail,
  resolvePowerPolicy,
  runPowerMonitorSelfTest,
} from "../scripts/injector.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const injectorPath = path.resolve(here, "../scripts/injector.mjs");
const injectorSource = await fs.readFile(injectorPath, "utf8");

assert.deepEqual(normalizePowerState(null), { covered: false, battery: false });
assert.deepEqual(normalizePowerState({ covered: "true", battery: 1 }), {
  covered: false, battery: false,
});
assert.deepEqual(normalizePowerState({ covered: true, battery: true, ambiguous: true }), {
  covered: false, battery: true,
});

const parsed = parsePowerMonitorLine(JSON.stringify({
  schemaVersion: 1,
  covered: true,
  minimized: false,
  occluded: true,
  foregroundFullscreen: true,
  battery: false,
  ambiguous: false,
  reason: "foreground-fullscreen",
}));
assert.equal(parsed.covered, true);
assert.equal(parsed.occluded, true);
assert.equal(parsed.foregroundFullscreen, true);
assert.equal(parsed.reason, "foreground-fullscreen");
assert.equal(parsePowerMonitorLine("{bad-json"), null);
assert.equal(parsePowerMonitorLine(JSON.stringify({
  schemaVersion: 2, covered: true, battery: false,
})), null);
assert.equal(parsePowerMonitorLine(JSON.stringify({
  schemaVersion: 1, covered: "yes", battery: false,
})), null);
assert.equal(parsePowerMonitorLine("x".repeat(2049)), null);
assert.equal(parsePowerMonitorLine(JSON.stringify({
  schemaVersion: 1, covered: true, ambiguous: true, battery: true, reason: "ambiguous-target",
})).covered, false, "Ambiguous targets must fail open instead of pausing playback.");

const filter = createPowerStateFilter({ trueSamples: 2 });
assert.deepEqual(filter({ covered: true, battery: false }), { covered: false, battery: false });
assert.deepEqual(filter({ covered: true, battery: true }), { covered: true, battery: true });
assert.deepEqual(filter({ covered: false, battery: true }), { covered: false, battery: true },
  "A visible sample must resume immediately after a covered streak.");
assert.deepEqual(filter({ covered: true, battery: false }), { covered: false, battery: false },
  "A new covered streak must start over after a visible sample.");
assert.deepEqual(filter({ covered: true, battery: false }), { covered: true, battery: false });

assert.deepEqual(resolvePowerPolicy({}), { pauseWhenCovered: true, saveOnBattery: false });
assert.deepEqual(resolvePowerPolicy({
  CODEX_DREAM_SKIN_POWER_PAUSE: "0",
  CODEX_DREAM_SKIN_BATTERY_SAVER: "1",
}), { pauseWhenCovered: false, saveOnBattery: true });
assert.deepEqual(resolvePowerEventDetail({ covered: true, battery: true }, {
  pauseWhenCovered: true, saveOnBattery: false,
}), { covered: true, battery: false },
  "Battery saving stays off unless the user explicitly opts in.");
assert.deepEqual(resolvePowerEventDetail({ covered: true, battery: true }, {
  pauseWhenCovered: false, saveOnBattery: true,
}), { covered: false, battery: true });

const dispatched = [];
vm.runInNewContext(powerEventExpression({ covered: true, battery: false }), {
  window: { dispatchEvent: (event) => { dispatched.push(event); return true; } },
  CustomEvent: class CustomEvent {
    constructor(type, init) { this.type = type; this.detail = init.detail; }
  },
});
assert.equal(dispatched.length, 1);
assert.equal(dispatched[0].type, "dream-skin-power");
assert.equal(dispatched[0].detail.covered, true);
assert.equal(dispatched[0].detail.battery, false);
assert.deepEqual(Object.keys(dispatched[0].detail).sort(), ["battery", "covered"]);
assert.equal(powerEventExpression({ covered: "yes", battery: 1 }),
  'window.dispatchEvent(new CustomEvent("dream-skin-power", { detail: { covered: false, battery: false } }))');

const evaluations = [];
let deliveryError = null;
const delivered = await notifyPowerSessions(new Map([
  ["a", { evaluate: async (expression) => { evaluations.push(expression); return true; } }],
  ["b", { evaluate: async () => { throw new Error("closed"); } }],
]), { covered: true, battery: false }, (error) => { deliveryError = error; });
assert.equal(delivered, 1);
assert.equal(evaluations.length, 1);
assert.match(evaluations[0], /dream-skin-power/);
assert.equal(deliveryError.message, "closed");

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.killed = false;
  }
  kill() {
    this.killed = true;
    this.emit("exit", 0, null);
  }
}

const spawns = [];
const scheduled = [];
let nextTimer = 1;
const logged = [];
const monitorStates = [];
const monitor = createPowerMonitor({
  platform: "win32",
  env: { SystemRoot: "C:\\Windows" },
  intervalMs: 875,
  trueSamples: 2,
  restartDelayMs: 500,
  spawnImpl(file, args, options) {
    const child = new FakeChild();
    spawns.push({ file, args, options, child });
    return child;
  },
  logger: { error: (message) => logged.push(message) },
  setTimeoutImpl(callback, delay) {
    const id = nextTimer++;
    scheduled.push({ id, callback, delay, cleared: false });
    return id;
  },
  clearTimeoutImpl(id) {
    const timer = scheduled.find((entry) => entry.id === id);
    if (timer) timer.cleared = true;
  },
  onState: (state, meta) => monitorStates.push({ state, meta }),
});

assert.equal(monitor.start(), true);
assert.equal(monitor.start(), false);
assert.equal(spawns.length, 1);
assert.match(spawns[0].file, /System32[\\/]WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/);
assert.equal(spawns[0].options.windowsHide, true);
assert.ok(!spawns[0].args.some((arg) => /ExecutionPolicy|Bypass/i.test(arg)),
  "The helper must not relax PowerShell execution policy.");
assert.equal(spawns[0].args.at(-2), "-EncodedCommand");
assert.ok(spawns[0].args.at(-1).length < 30000,
  "The encoded helper must fit the Windows process command-line budget.");

const child = spawns[0].child;
child.stdout.emit("data", JSON.stringify({
  schemaVersion: 1, covered: true, battery: false, reason: "minimized",
}) + "\n");
assert.deepEqual(monitor.state, { covered: false, battery: false });
assert.deepEqual(monitorStates.at(-1).state, { covered: false, battery: false });
assert.equal(monitorStates.at(-1).meta.changed, false);
child.stdout.emit("data", JSON.stringify({
  schemaVersion: 1, covered: true, battery: true, reason: "foreground-fullscreen",
}) + "\n");
assert.deepEqual(monitor.state, { covered: true, battery: true });
assert.equal(monitorStates.at(-1).meta.changed, true);
assert.equal(monitorStates.at(-1).meta.raw.reason, "foreground-fullscreen");

child.emit("exit", 1, null);
assert.deepEqual(monitor.state, { covered: false, battery: false },
  "A dead probe must fail open so the renderer cannot stay paused.");
assert.equal(monitorStates.at(-1).meta.safeFallback, true);
assert.equal(scheduled.length, 1);
assert.equal(scheduled[0].delay, 500);
assert.equal(logged.length, 1);
scheduled[0].cleared = true;
scheduled[0].callback();
assert.equal(spawns.length, 2);

monitor.stop();
assert.equal(spawns[1].child.killed, true);
assert.equal(scheduled.every((entry) => entry.cleared), true);

let disabledSpawns = 0;
const disabled = createPowerMonitor({
  platform: "win32",
  env: { CODEX_DREAM_SKIN_POWER_MONITOR: "0" },
  spawnImpl() { disabledSpawns += 1; return new FakeChild(); },
});
assert.equal(disabled.disabled, true);
assert.equal(disabled.start(), false);
assert.equal(disabledSpawns, 0);
assert.equal(createPowerMonitor({
  platform: "linux",
  spawnImpl() { disabledSpawns += 1; return new FakeChild(); },
}).start(), false);
assert.equal(disabledSpawns, 0);

const args = powerMonitorArguments(1234);
assert.equal(args.at(-2), "-EncodedCommand");
const bootstrap = Buffer.from(args.at(-1), "base64").toString("utf16le");
const packed = bootstrap.match(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/)?.[1];
assert.ok(packed, "Encoded bootstrap must carry the immutable helper payload.");
const decodedScript = gunzipSync(Buffer.from(packed, "base64")).toString("utf8");
assert.equal(decodedScript, POWER_MONITOR_SCRIPT.replace("__INTERVAL_MS__", "1234"));

assert.match(POWER_MONITOR_SCRIPT, /GetSystemPowerStatus/);
assert.match(POWER_MONITOR_SCRIPT, /EnumWindows/);
assert.match(POWER_MONITOR_SCRIPT, /IsIconic/);
assert.match(POWER_MONITOR_SCRIPT, /GetForegroundWindow/);
assert.match(POWER_MONITOR_SCRIPT, /DwmGetWindowAttribute/);
assert.match(POWER_MONITOR_SCRIPT, /OpenAI\.Codex_2p2nqsd0c76g0/);
assert.match(POWER_MONITOR_SCRIPT, /Shell_TrayWnd/);
assert.match(POWER_MONITOR_SCRIPT, /Progman/);
assert.match(POWER_MONITOR_SCRIPT, /WS_EX_LAYERED/);
assert.match(POWER_MONITOR_SCRIPT, /LWA_COLORKEY/);
assert.match(POWER_MONITOR_SCRIPT, /foreground-fullscreen/);
assert.match(POWER_MONITOR_SCRIPT, /ambiguous-target/);
assert.doesNotMatch(POWER_MONITOR_SCRIPT,
  /Out-File|Set-Content|WriteAllText|New-Item|Remove-Item|Start-Process|Invoke-WebRequest|Invoke-RestMethod/,
  "The external probe must remain read-only and must not create state files or spawn other processes.");
assert.doesNotMatch(POWER_MONITOR_SCRIPT, /GetWindowText|GetForegroundWindowTitle/,
  "The probe must not read or emit private window titles.");

const fakeSelfTestChild = new FakeChild();
const selfTest = await runPowerMonitorSelfTest({
  platform: "win32",
  env: { SystemRoot: "C:\\Windows" },
  spawnImpl(file, spawnArgs, options) {
    fakeSelfTestChild.file = file;
    fakeSelfTestChild.args = spawnArgs;
    fakeSelfTestChild.env = options.env;
    queueMicrotask(() => {
      fakeSelfTestChild.stdout.emit("data", '{"pass":true}\n');
      fakeSelfTestChild.emit("exit", 0, null);
    });
    return fakeSelfTestChild;
  },
});
assert.deepEqual(selfTest, { pass: true });
assert.equal(fakeSelfTestChild.env.DREAMSKIN_POWER_SELFTEST, "1");
assert.equal(await runPowerMonitorSelfTest({ platform: "linux" }).then((result) => result.skipped),
  "non-windows");

assert.match(injectorSource, /powerMonitor\.start\(\)/,
  "The watch loop must start external power detection.");
assert.match(injectorSource, /powerMonitor\.stop\(\)/,
  "The watch loop must stop the helper on shutdown.");
assert.match(injectorSource, /notifyPowerSessions\(sessions, latestPowerDetail/,
  "Power snapshots must be dispatched to active renderer sessions.");
assert.match(injectorSource, /resolvePowerEventDetail\(sample, powerPolicy\)/,
  "Battery policy must be applied before the renderer event.");
assert.match(injectorSource, /dream-skin-power/);

console.log("PASS: Windows power awareness is opt-in battery-safe, fail-open, and read-only.");
