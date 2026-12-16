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
/usr/bin/mkdir -p "$TMP/bin"
/usr/bin/cat > "$TMP/bin/curl" <<'FAKE'
#!/bin/bash
exit 7
FAKE
/bin/chmod 755 "$TMP/bin/curl"

write_response() {
  /usr/bin/printf '%s' "$1" > "$TMP/response.json"
}

# run_update <mode> [response-json]
# mode "api": curl stub fails (API unreachable); "file": response fixture.
run_update() {
  local mode="$1"
  local response="${2:-}"
  if [ "$mode" = "file" ]; then
    write_response "$response"
    CODEX_DREAM_SKIN_TEST_RESPONSE_FILE="$TMP/response.json" NODE="$NODE" \
      /bin/bash "$ROOT/scripts/check-update-linux.sh" ${3:-} 2>"$TMP/err.log"
  else
    PATH="$TMP/bin:$PATH" NODE="$NODE" \
      /bin/bash "$ROOT/scripts/check-update-linux.sh" ${3:-} 2>"$TMP/err.log"
  fi
}

expect_quiet_success() {
  local label="$1"
  local out=""
  if ! out="$(run_update "$2" "${3:-}" "${4:-}")"; then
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

# Newer release with a Linux asset: normal output.
OUT="$(run_update file '{"tag_name":"v1.9.3","assets":[{"name":"CodexDreamSkin-v1.9.3-linux-amd64.tar.gz"}]}')"
case "$OUT" in
  *"v1.9.2 -> v1.9.3; update=true"*) ;;
  *) printf 'newer linux release should report update=true, got: %s\n' "$OUT" >&2; exit 1 ;;
esac

# .deb assets also count as Linux assets.
OUT="$(run_update file '{"tag_name":"v1.9.3","assets":[{"name":"codex-dream-skin_1.9.3_amd64.deb"}]}')"
case "$OUT" in
  *"v1.9.2 -> v1.9.3; update=true"*) ;;
  *) printf 'deb asset should count as a linux asset, got: %s\n' "$OUT" >&2; exit 1 ;;
esac

# Older release: no update, normal output.
OUT="$(run_update file '{"tag_name":"v1.9.1","assets":[{"name":"CodexDreamSkin-v1.9.1-linux-amd64.tar.gz"}]}')"
case "$OUT" in
  *"v1.9.2 -> v1.9.1; update=false"*) ;;
  *) printf 'older release should report update=false, got: %s\n' "$OUT" >&2; exit 1 ;;
esac

# Degraded conditions: silent, non-fatal.
expect_quiet_success "api unreachable" api
expect_quiet_success "release without linux assets (macos-only hotfix)" file \
  '{"tag_name":"v1.9.3","assets":[{"name":"CodexDreamSkin-v1.9.3-macOS.zip"}]}'
expect_quiet_success "release with empty assets" file \
  '{"tag_name":"v1.9.3","assets":[]}'
expect_quiet_success "response without a tag" file '{"error":"Not Found"}'
expect_quiet_success "unparsable response" file 'not-json-at-all'
expect_quiet_success "json mode, no linux assets" file \
  '{"tag_name":"v1.9.3","assets":[{"name":"CodexDreamSkin-v1.9.3-macOS.zip"}]}' '--json'

printf 'check-update tests passed\n'
