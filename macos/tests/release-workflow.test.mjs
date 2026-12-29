import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const workflowPath = path.resolve(here, "../../.github/workflows/release.yml");
const workflow = await fs.readFile(workflowPath, "utf8");
const attributes = await fs.readFile(path.resolve(here, "../../.gitattributes"), "utf8");

assert.match(
  workflow,
  /^\s+ref: \$\{\{ github\.sha \}\}\s*$/m,
  "The release guard must check out the immutable event commit.",
);
assert.doesNotMatch(
  workflow,
  /^\s+ref: main\s*$/m,
  "The release guard must not check out moving main.",
);
assert.match(
  workflow,
  /^\s+event_sha="\$\(git rev-parse HEAD\)"\s*$/m,
  "The release candidate must derive from the checked-out event commit.",
);
assert.match(workflow, /^\s+release_sha="\$event_sha"\s*$/m);
assert.doesNotMatch(
  workflow,
  /main_sha="\$\(git rev-parse origin\/main\)"/,
  "The release candidate must not be rebound to a later origin/main tip.",
);

// Cross-platform version parity: the Linux packages published by release.yml
// must carry the same version as the macOS payload.
const macosVersion = (await fs.readFile(path.resolve(here, "../VERSION"), "utf8")).trim();
const linuxVersion = (await fs.readFile(path.resolve(here, "../../linux/VERSION"), "utf8")).trim();
assert.equal(linuxVersion, macosVersion, "linux/VERSION must match macos/VERSION");

for (const linuxGeneratedPath of [
  "linux/assets/** text eol=lf",
  "linux/scripts/image-metadata.mjs text eol=lf",
  "linux/scripts/validate-safe-css-file.mjs text eol=lf",
]) {
  assert.ok(
    attributes.includes(linuxGeneratedPath),
    `${linuxGeneratedPath} must stay LF so sync checks are stable on Windows`,
  );
}

assert.match(
  workflow,
  /REPOSITORY_URL="\$\{GITHUB_SERVER_URL\}\/\$\{GITHUB_REPOSITORY\}"/,
  "Generated release notes must link to the repository running the workflow.",
);
assert.match(workflow, /\$\{REPOSITORY_URL\}\/releases\/download/);
assert.doesNotMatch(
  workflow,
  /https:\/\/github\.com\/Fei-Away\/Codex-Dream-Skin\/(?:releases\/download|blob\/v\$\{VERSION\})/,
  "Generated release notes must not send fork releases to a hard-coded repository.",
);
assert.doesNotMatch(
  workflow,
  /if \[\[ "\$EVENT_NAME" == "workflow_dispatch" \]\]; then\s+release_sha="\$tag_commit"/,
  "A manual dispatch must not resume an existing unpublished tag commit; an unchanged version must fail instead.",
);
// Run the actual guard without a remote. A same-version push must stop
// before either querying GitHub or selecting a release candidate.
const guard = workflow.split("      - name: Match main versions and release state")[1]
  .split("        run: |\n")[1].split("\n  regressions:")[0].replace(/^ {10}/gm, "");
const doubles = `
git() {
  case "$1:$2" in
    rev-parse:HEAD) echo "$EVENT_COMMIT" ;;
    rev-parse:*) echo "$TAG_COMMIT" ;;
    show:before:macos/VERSION) echo "$BEFORE_VERSION" ;;
    show:*) cat "\${2#*:}" ;;
    ls-remote:*) if [[ -n "$TAG_COMMIT" ]]; then echo "$TAG_COMMIT refs/tags/v$version"; fi ;;
    tag:*) echo v0.0.1 ;;
    *) exit 91 ;;
  esac
}
gh() {
  if [[ "$BEFORE_VERSION" == "$version" && "$EVENT_NAME" == push ]]; then exit 92; fi
  case "$RELEASE" in
    published) echo '{"isDraft":false}' ;;
    draft) echo '{"isDraft":true}' ;;
    *) return 1 ;;
  esac
}
jq() { node -pe 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).isDraft ? "draft" : "published"'; }
`;
const scenarios = [
  // event, previous version, event commit, tag target, release, expected
  ["push", "0.0.1", "A", "", "", true],
  ["push", "9999.0.0", "A", "", "", "reject"],
  ["push", macosVersion, "B", "", "", false],
  ["push", macosVersion, "B", "A", "draft", false],
  ["push", macosVersion, "B", "A", "published", false],
  ["push", "0.0.1", "A", "B", "", "reject"],
  ["workflow_dispatch", "", "A", "", "", "reject"],
  ["workflow_dispatch", "", "B", "A", "draft", "reject"],
  ["workflow_dispatch", "", "A", "A", "draft", true],
  ["workflow_dispatch", "", "A", "A", "published", false],
];
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dream-guard-"));
try {
  for (const [event, before, commit, tag, release, expected] of scenarios) {
    const output = path.join(dir, "outputs");
    await fs.writeFile(output, "");
    const result = spawnSync("bash", ["-c", doubles + guard], {
      cwd: path.resolve(here, "../.."), encoding: "utf8",
      env: { PATH: process.env.PATH, EVENT_NAME: event, BEFORE_SHA: "before", BEFORE_VERSION: before,
        GITHUB_OUTPUT: output, RELEASE: release, EVENT_COMMIT: commit, TAG_COMMIT: tag },
    });
    const vars = Object.fromEntries((await fs.readFile(output, "utf8")).trim().split("\n").map(row => row.split("=")));
    const message = [event, before, commit, tag, release, result.stderr].join(" ");
    assert.equal(result.status, expected === "reject" ? 1 : 0, message);
    if (expected === "reject") assert.equal(vars.should_release, undefined, message);
    else assert.equal(vars.should_release, String(expected), message);
    if (expected === true) assert.equal(vars.release_sha, commit, message);
  }
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
assert.match(
  workflow,
  /Public \$tag predates the current release payload; skipping legacy tag parity checks\./,
  "A published pre-Linux tag must remain a no-op when the version is unchanged.",
);
assert.match(workflow, /cat "docs\/releases\/v\${VERSION}\.md" > release-notes\.md/,
  "Version-specific changes and contributor credits must reach the public release notes.");

console.log("PASS: Release workflow binds assets and tag to the exact event commit.");
