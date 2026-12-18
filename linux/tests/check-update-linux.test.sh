#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
NODE="${NODE:-$(command -v node)}"
[ -x "$NODE" ] || { printf 'node was not found. Install nodejs (>= 22) first.\n' >&2; exit 1; }
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-update.XXXXXX)"
trap '/bin/rm -rf "$TMP"' EXIT

# Update checks target this fork and degrade silently: an unreachable GitHub
# API, an invalid response, or a latest release without Linux assets must
# all exit 0 without printing anything (never suggest installing anything).
# The network path cannot be stubbed (/usr/bin/curl is an absolute path on
# purpose, matching this script family's judgement-command convention), so
# fetch failure is asserted as a source guard; response handling runs against
# fixture files through CODEX_DREAM_SKIN_TEST_RESPONSE_FILE.
/usr/bin/grep -Fq 'if ! /usr/bin/curl' "$ROOT/scripts/check-update-linux.sh" \
  || { printf 'update fetch must use absolute-path /usr/bin/curl\n' >&2; exit 1; }
/usr/bin/grep -A 12 'if ! /usr/bin/curl' "$ROOT/scripts/check-update-linux.sh" \
  | /usr/bin/grep -Fq 'quiet_exit' \
  || { printf 'a failed fetch must exit 0 via quiet_exit\n' >&2; exit 1; }

write_response() {
  /usr/bin/printf '%s' "$1" > "$TMP/response.json"
}

run_update() {
  local response="$1"
  shift
  write_response "$response"
  CODEX_DREAM_SKIN_TEST_RESPONSE_FILE="$TMP/response.json" NODE="$NODE" \
    /bin/bash "$ROOT/scripts/check-update-linux.sh" "$@" 2>"$TMP/err.log"
}

expect_quiet_success() {
  local label="$1"
  local out=""
  shift
  if ! out="$(run_update "$@")"; then
    printf 'update check (%s) must exit 0, got failure\n' "$label" >&2
    exit 1
  fi
  if [ -n "$out" ]; then
    printf 'update check (%s) must stay silent, printed: %s\n' "$label" "$out" >&2
    exit 1
  fi
}

# Repository identity points at the fork.
/usr/bin/grep -Fq 'REPOSITORY="CCDawn/Codex-Dynamic-Skin"' "$ROOT/scripts/check-update-linux.sh"
if /usr/bin/grep -q 'Fei-Away' "$ROOT/scripts/check-update-linux.sh"; then
  printf 'update check must not reference the upstream repository\n' >&2
  exit 1
fi

# The "current" side of the comparison must track linux/VERSION so this test
# survives version bumps; the fixture releases stay just above/below it.
CURRENT_VERSION="$(/usr/bin/tr -d '[:space:]' < "$ROOT/VERSION")"

# Newer release with a Linux asset: normal output.
OUT="$(run_update '{"tag_name":"v1.10.1","assets":[{"name":"CodexDreamSkin-v1.10.1-linux-amd64.tar.gz"}]}')"
case "$OUT" in
  *"v$CURRENT_VERSION -> v1.10.1; update=true"*) ;;
  *) printf 'newer linux release should report update=true, got: %s\n' "$OUT" >&2; exit 1 ;;
esac

# .deb assets also count as Linux assets.
OUT="$(run_update '{"tag_name":"v1.10.1","assets":[{"name":"codex-dream-skin_1.10.1_amd64.deb"}]}')"
case "$OUT" in
  *"v$CURRENT_VERSION -> v1.10.1; update=true"*) ;;
  *) printf 'deb asset should count as a linux asset, got: %s\n' "$OUT" >&2; exit 1 ;;
esac

# Older release: no update, normal output.
OUT="$(run_update '{"tag_name":"v1.9.1","assets":[{"name":"CodexDreamSkin-v1.9.1-linux-amd64.tar.gz"}]}')"
case "$OUT" in
  *"v$CURRENT_VERSION -> v1.9.1; update=false"*) ;;
  *) printf 'older release should report update=false, got: %s\n' "$OUT" >&2; exit 1 ;;
esac

# Degraded conditions: silent, non-fatal.
expect_quiet_success "release without linux assets (macos-only hotfix)" \
  '{"tag_name":"v1.10.1","assets":[{"name":"CodexDreamSkin-v1.10.1-macOS.zip"}]}'
expect_quiet_success "release with empty assets" \
  '{"tag_name":"v1.10.1","assets":[]}'
expect_quiet_success "response without a tag" '{"error":"Not Found"}'
expect_quiet_success "unparsable response" 'not-json-at-all'
expect_quiet_success "json mode, no linux assets" \
  '{"tag_name":"v1.10.1","assets":[{"name":"CodexDreamSkin-v1.10.1-macOS.zip"}]}' '--json'

printf 'check-update tests passed\n'
