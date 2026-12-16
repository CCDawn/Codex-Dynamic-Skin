#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
# Isolate before sourcing: the guarded cases below exercise fail(), which
# appends to START_ERROR_LOG under XDG_STATE_HOME — never the real
# ~/.local/state tree.
XDG_STATE_HOME="$(/usr/bin/mktemp -d /tmp/dreamskin-deploy-state.XXXXXX)"
export XDG_STATE_HOME
. "$ROOT/scripts/common-linux.sh"

TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-deploy.XXXXXX)"
trap '/bin/rm -rf "$TMP" "$XDG_STATE_HOME"' EXIT

# User-facing installs must not hard-depend on rsync: deploy_tree_with_fallback
# uses rsync when present and falls back to cp -a plus destination cleanup
# otherwise. Both paths must exclude .git/, .DS_Store, release/, runtime/.
SRC="$TMP/src"
DST_BASE="$TMP/dst"
/usr/bin/mkdir -p "$SRC/scripts" "$SRC/sub" "$SRC/.git" "$SRC/release" "$SRC/runtime"
/usr/bin/printf 'engine\n' > "$SRC/scripts/common-linux.sh"
/usr/bin/printf 'asset\n' > "$SRC/sub/asset.txt"
/usr/bin/printf 'git\n' > "$SRC/.git/config"
/usr/bin/printf 'release\n' > "$SRC/release/bundle.tar.gz"
/usr/bin/printf 'runtime\n' > "$SRC/runtime/injector.js"
/usr/bin/printf 'junk\n' > "$SRC/sub/.DS_Store"
/usr/bin/printf 'junk\n' > "$SRC/.DS_Store"

assert_deployed() {
  local dst="$1" label="$2"
  [ -f "$dst/scripts/common-linux.sh" ] || { printf '%s: engine file missing\n' "$label" >&2; exit 1; }
  [ -f "$dst/sub/asset.txt" ] || { printf '%s: nested file missing\n' "$label" >&2; exit 1; }
  [ ! -e "$dst/.git" ] || { printf '%s: .git leaked into deployment\n' "$label" >&2; exit 1; }
  [ ! -e "$dst/release" ] || { printf '%s: release/ leaked into deployment\n' "$label" >&2; exit 1; }
  [ ! -e "$dst/runtime" ] || { printf '%s: runtime/ leaked into deployment\n' "$label" >&2; exit 1; }
  if [ -e "$dst/sub/.DS_Store" ] || [ -e "$dst/.DS_Store" ]; then
    printf '%s: .DS_Store leaked into deployment\n' "$label" >&2
    exit 1
  fi
}

# Guards: empty, root, non-existent, or self-referential targets fail closed
# (deploy_tree_with_fallback reports through fail, so each case runs in a
# subshell) and leave the source tree untouched.
source_fingerprint() {
  /usr/bin/find "$SRC" -type f -exec sha256sum {} + | /usr/bin/sort | /usr/bin/sha256sum
}
GUARD_BEFORE="$(source_fingerprint)"
for guard_case in "" / "$TMP/not-a-directory" "$SRC" "$SRC/sub"; do
  if ( deploy_tree_with_fallback "$SRC" "$guard_case" ) >/dev/null 2>&1; then
    printf 'deploy target guard missed case: %s\n' "${guard_case:-<empty>}" >&2
    exit 1
  fi
done
[ "$(source_fingerprint)" = "$GUARD_BEFORE" ] \
  || { printf 'deploy target guard disturbed the source tree\n' >&2; exit 1; }

# Fallback path (exercised even on hosts that have rsync).
DST="$DST_BASE/fallback"
/usr/bin/mkdir -p "$DST"
DREAMSKIN_FORCE_RSYNC_FALLBACK=1 deploy_tree_with_fallback "$SRC" "$DST"
assert_deployed "$DST" "cp -a fallback"

# rsync path when the tool is available (skipped where it is not).
if command -v rsync >/dev/null 2>&1; then
  DST="$DST_BASE/rsync"
  /usr/bin/mkdir -p "$DST"
  deploy_tree_with_fallback "$SRC" "$DST"
  assert_deployed "$DST" "rsync"
fi

printf 'deploy fallback tests passed\n'
