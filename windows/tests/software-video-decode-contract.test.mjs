import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => fs.readFile(path.resolve(here, "../scripts", name), "utf8");
const readTest = (name) => fs.readFile(path.resolve(here, name), "utf8");
const [start, common, injector, verify] = await Promise.all([
  read("start-dream-skin.ps1"),
  read("common-windows.ps1"),
  read("injector.mjs"),
  read("verify-dream-skin.ps1"),
]);

function sourceSection(source, startNeedle, endNeedle) {
  const start = source.indexOf(startNeedle);
  const end = source.indexOf(endNeedle, start + startNeedle.length);
  assert.ok(start >= 0 && end > start, `Could not isolate ${startNeedle}`);
  return source.slice(start, end);
}

test("normal startup keeps software video decoding opt-in and one-shot", () => {
  assert.match(start, /\[switch\]\$SoftwareVideoDecode/);
  assert.equal(
    (start.match(/--disable-accelerated-video-decode/g) || []).length,
    1,
    "Only the explicit launch-argument branch may disable accelerated video decoding.",
  );
  assert.match(
    start,
    /if \(\$SoftwareVideoDecode\) \{ \$arguments \+= '--disable-accelerated-video-decode' \}/,
  );
  assert.match(start, /Start-DreamSkinCodexForDebugging -Codex \$codex -Arguments \$arguments/);
  const ordinaryLaunches = start.match(/Start-DreamSkinCodex -Codex \$codex/g) || [];
  assert.ok(ordinaryLaunches.length >= 2, "Ordinary reopen paths must remain available.");
  assert.doesNotMatch(
    start,
    /Start-DreamSkinCodex -Codex \$codex[^\r\n]*(?:--disable|--software-video-decode)/,
  );
});

test("explicit software decoding rejects unverified reuse without a stop path", () => {
  const reuse = sourceSection(
    start,
    "if ($SoftwareVideoDecode -and $debugReady -and -not $RestartExisting) {",
    "$hiddenSessionIdentity = $null",
  );
  assert.match(
    reuse,
    /Get-DreamSkinCodexSoftwareVideoDecodeArgumentStatus `[\s\S]*?-Port \$Port -Codex \$codex -VerifiedIdentity \$cdpIdentity/,
  );
  assert.match(reuse, /if \(\$existingDecodeStatus -cne 'forwarded'\) \{/);
  assert.match(reuse, /Save your work, quit Codex completely, and retry with -SoftwareVideoDecode\./);
  assert.doesNotMatch(reuse, /\$PromptRestart|\$debugReady = \$false|Stop-DreamSkinCodex|\$cdpIdentity = \$null/);
  assert.match(start, /if \(\$RestartExisting -and \$debugReady\) \{[\s\S]*?\$debugReady = \$false/);
});

test("software-decode arguments follow the unique verified TCP port owner", () => {
  const uniqueOwner = sourceSection(
    common,
    "function Get-DreamSkinUniquePortOwnerProcessId {",
    "function Get-DreamSkinCodexSoftwareVideoDecodeArgumentStatus {",
  );
  assert.match(uniqueOwner, /Get-DreamSkinPortListeners -Port \$Port/);
  assert.match(uniqueOwner, /LocalAddress -notin @\('127\.0\.0\.1', '::1'\)/);
  assert.match(uniqueOwner, /\[int\]::TryParse\("\$\(\$listener\.OwningProcess\)"/);
  assert.match(uniqueOwner, /elseif \(\$ownerProcessId -ne \$candidate\) \{[\s\S]*?return \$null/);

  const status = sourceSection(
    common,
    "function Get-DreamSkinCodexSoftwareVideoDecodeArgumentStatus {",
    "function ConvertTo-DreamSkinProcessArgument {",
  );
  assert.match(status, /Get-DreamSkinUniquePortOwnerProcessId -Port \$Port/);
  assert.match(status, /Get-DreamSkinVerifiedCdpIdentity -Port \$Port -Codex \$Codex/);
  assert.match(status, /BrowserId\)" -cne \$expectedBrowserId/);
  assert.match(status, /Get-CimInstance Win32_Process -Filter "ProcessId = \$ownerProcessId"/);
  assert.match(status, /Test-DreamSkinPathEqual -Left \$processPath -Right \$Codex\.Executable/);
  assert.match(status, /\$confirmedOwnerProcessId = Get-DreamSkinUniquePortOwnerProcessId -Port \$Port/);
  assert.match(status, /-not \(Test-DreamSkinCommandLineStandaloneArgument -CommandLine \$commandLine -Argument \$portFlag\)/);
  assert.match(status, /Test-DreamSkinCommandLineStandaloneArgument -CommandLine \$commandLine -Argument \$flag/);
  assert.match(status, /return 'forwarded'[\s\S]*?return 'not-forwarded'[\s\S]*?catch \{[\s\S]*?return 'uninspectable'/);
  assert.doesNotMatch(status, /Get-DreamSkinCodexProcesses|\$Processes/);

  const afterLaunch = sourceSection(
    start,
    "$softwareVideoDecodeStatus = Get-DreamSkinCodexSoftwareVideoDecodeArgumentStatus",
    "$startFailureCategory = 'state-reconciliation-failed'",
  );
  assert.match(afterLaunch, /-Port \$Port -Codex \$codex -VerifiedIdentity \$cdpIdentity/);
  assert.match(afterLaunch, /\$softwareVideoDecodeRequested = \$softwareVideoDecodeStatus -ceq 'forwarded'/);
  assert.match(afterLaunch, /\$suppressDecodeCompatibilityHint = \$softwareVideoDecodeStatus -ceq 'uninspectable'/);
  assert.match(afterLaunch, /\$appearanceRecovery = 'blocked'/);
  assert.match(afterLaunch, /Startup appearance recovery is blocked until Codex is fully quit/);
  assert.match(afterLaunch, /did not receive -SoftwareVideoDecode[\s\S]*?Save your work, quit Codex completely/);
  assert.match(afterLaunch, /launch arguments could not be verified[\s\S]*?Save your work, quit Codex completely/);
  assert.doesNotMatch(afterLaunch, /Write-Warning|Stop-DreamSkinCodex|Start-DreamSkinCodex/,
    "Owner argument mismatch must not add a process stop or restart path.");
  assert.match(afterLaunch, /Codex is already running without -SoftwareVideoDecode[\s\S]*?Save your work, quit Codex completely/);
  assert.match(
    start,
    /if \(\$softwareVideoDecodeRequested\) \{ \$verifyArguments \+= '--software-video-decode' \}[\s\S]*?elseif \(\$suppressDecodeCompatibilityHint\) \{ \$verifyArguments \+= '--suppress-decode-compatibility-hint' \}/,
  );
  assert.match(
    start,
    /if \(\$softwareVideoDecodeRequested\) \{ \$onceArguments \+= '--software-video-decode' \}[\s\S]*?elseif \(\$suppressDecodeCompatibilityHint\) \{ \$onceArguments \+= '--suppress-decode-compatibility-hint' \}/,
  );
});

test("standalone verification mirrors the owner launch state without duplicate advice", () => {
  assert.match(
    verify,
    /Get-DreamSkinCodexSoftwareVideoDecodeArgumentStatus `[\s\S]*?-Port \$Port -Codex \$codex -VerifiedIdentity \$cdpIdentity/,
  );
  assert.match(
    verify,
    /if \(\$softwareVideoDecodeStatus -ceq 'forwarded'\) \{[\s\S]*?\$arguments \+= '--software-video-decode'[\s\S]*?\} elseif \(\$softwareVideoDecodeStatus -ceq 'uninspectable'\) \{[\s\S]*?\$arguments \+= '--suppress-decode-compatibility-hint'/,
  );
  assert.ok(verify.indexOf("$softwareVideoDecodeStatus") < verify.indexOf("& $node.Path @arguments"));
  assert.match(injector, /softwareVideoDecode: false/);
  assert.match(injector, /suppressDecodeCompatibilityHint: false/);
  assert.match(injector, /arg === "--software-video-decode"/);
  assert.match(injector, /arg === "--suppress-decode-compatibility-hint"/);
  assert.match(injector, /verificationOptions = \{[\s\S]*?softwareVideoDecode: options\.softwareVideoDecode === true,[\s\S]*?suppressDecodeCompatibilityHint: options\.suppressDecodeCompatibilityHint === true/);
});

test("decode hints are produced and collected only for active playback failures", async () => {
  assert.match(injector, /const suppressDecodeCompatibilityHint =[\s\S]*?verificationOptions\?\.suppressDecodeCompatibilityHint === true;/);
  assert.match(injector, /const renderedShellPass = result\.installed/);
  assert.match(
    injector,
    /const activeVideoPlayback = result\.mediaType === 'video' && result\.transport !== 'poster' &&[\s\S]*?documentPass && !visibilityDeferred && result\.mediaPresent &&[\s\S]*?Number\.isFinite\(reveal\) && reveal > 0 && opacityMatches &&[\s\S]*?media\?\.error\?\.code === 3 && !\(recoveredFrame > 0\);/,
  );
  assert.match(
    injector,
    /result\.decodePlaybackFailed = Boolean\(renderedShellPass && activeVideoPlayback && !videoPass\);[\s\S]*?result\.decodeCompatibilityHint = result\.decodePlaybackFailed\s*\? \$\{JSON\.stringify\(compatibilityHint\)\} : null;/,
  );

  const collector = sourceSection(
    start,
    "function Get-DreamSkinDecodeCompatibilityHint {",
    "function Restore-DreamSkinStartupThemeSelection {",
  );
  assert.match(collector, /\$result\.decodePlaybackFailed -isnot \[bool\] -or -not \[bool\]\$result\.decodePlaybackFailed/);
  assert.match(collector, /\$result\.documentHidden -isnot \[bool\] -or \[bool\]\$result\.documentHidden/);
  assert.match(collector, /\$result\.mediaType -cne 'video' -or \$result\.transport -ceq 'poster'/);
  assert.match(collector, /\$result\.mediaErrorCode -ne 3/);
  assert.match(collector, /\$result\.mediaReady -isnot \[bool\] -or \[bool\]\$result\.mediaReady/);
  assert.match(collector, /\$readiness\.documentPass[\s\S]*?\$readiness\.viewportPass[\s\S]*?\$readiness\.structurePass[\s\S]*?\$readiness\.windowPass[\s\S]*?\$readiness\.visibilityDeferred -eq \$true/);

  const fixture = await readTest("start-verified-skin-preserved.tests.ps1");
  assert.match(fixture, /decodePlaybackFailed":true/);
  assert.match(fixture, /hiddenDecodePayload/);
  assert.match(fixture, /posterDecodePayload/);
  assert.match(fixture, /otherFailureDecodePayload/);
});
