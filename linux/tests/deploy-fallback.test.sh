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
# Source inside the target is equally rejected (target "$SRC/sub/deeper").
/usr/bin/mkdir -p "$SRC/sub/deeper"
if ( deploy_tree_with_fallback "$SRC" "$SRC/sub/deeper" ) >/dev/null 2>&1; then
  printf 'deploy target guard missed source-inside-target case\n' >&2
  exit 1
fi
/usr/bin/rmdir "$SRC/sub/deeper"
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

# Conditional cleanup: entries the source does not carry must survive in the
# destination (the cleanup exists to mirror the source's exclusions, not to
# wipe whatever happens to be in the target directory).
SRC2="$TMP/src-plain"
DST2="$DST_BASE/keep"
/usr/bin/mkdir -p "$SRC2/scripts" "$DST2/.git" "$DST2/release" "$DST2/runtime" "$DST2/sub"
/usr/bin/printf 'engine\n' > "$SRC2/scripts/common-linux.sh"
/usr/bin/printf 'pre-existing\n' > "$DST2/.git/config"
/usr/bin/printf 'pre-existing\n' > "$DST2/release/bundle.tar.gz"
/usr/bin/printf 'pre-existing\n' > "$DST2/runtime/injector.js"
/usr/bin/printf 'pre-existing\n' > "$DST2/sub/.DS_Store"
DREAMSKIN_FORCE_RSYNC_FALLBACK=1 deploy_tree_with_fallback "$SRC2" "$DST2"
[ -f "$DST2/scripts/common-linux.sh" ] \
  || { printf 'conditional cleanup: engine file missing\n' >&2; exit 1; }
for kept in .git/config release/bundle.tar.gz runtime/injector.js sub/.DS_Store; do
  [ -f "$DST2/$kept" ] \
    || { printf 'conditional cleanup removed pre-existing %s the source never had\n' "$kept" >&2; exit 1; }
done

printf 'deploy fallback tests passed\n'
