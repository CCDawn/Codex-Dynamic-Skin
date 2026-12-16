#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
. "$ROOT/scripts/common-linux.sh"

TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-profile-filter.XXXXXX)"
CODEX_EXE="$(/usr/bin/readlink -f /bin/sh)"
PROC_A=""
PROC_B=""
PROC_C=""
cleanup() {
  for pid in "$PROC_A" "$PROC_B" "$PROC_C"; do
    [ -n "$pid" ] || continue
    /bin/kill "$pid" 2>/dev/null || true
  done
  /bin/rm -rf "$TMP"
}
trap cleanup EXIT
export CODEX_EXE

# CODEX_DREAM_SKIN_USER_DATA_DIR narrows every "is this our app" decision to
# the instance carrying that exact --user-data-dir value, so a skin instance
# can coexist with another app instance on a different profile without
# stop/restart ever signalling it. Probe processes are /bin/sh copies: the
# shell keeps its full command line (including the profile token) while it
# waits for its short-lived sleep child, and its exe canonicalizes to
# CODEX_EXE. A sibling "-evil" token covers the /a/b vs /a/bc prefix trap.

PROFILE="$TMP/isolated-profile"

# Long-lived probes: the suite must never fail because a probe expired
# before the assertions ran. The variable is exported because
# codex_main_pids runs inside a process substitution, and its profile
# filter must be visible there too.
/bin/sh -c 'sleep 30' sh "--user-data-dir=$PROFILE" >/dev/null 2>&1 &
PROC_A=$!
/bin/sh -c 'sleep 30' sh >/dev/null 2>&1 &
PROC_B=$!
/bin/sh -c 'sleep 30' sh "--user-data-dir=$PROFILE-evil" >/dev/null 2>&1 &
PROC_C=$!
CODEX_DREAM_SKIN_USER_DATA_DIR="$PROFILE"
export CODEX_DREAM_SKIN_USER_DATA_DIR
/bin/sleep 0.4

contains_pid() {
  # Exact-line match: codex_main_pids returns one pid per line and the probe
  # can sit on any line (head/middle/tail).
  /usr/bin/printf '%s\n' "$1" | /usr/bin/grep -Fqx -- "$2"
}

# With the variable set: only the exact-profile instance is selected.
CODEX_DREAM_SKIN_USER_DATA_DIR="$PROFILE"
PIDS="$(codex_main_pids)"
contains_pid "$PIDS" "$PROC_A" || { printf 'exact-profile instance must be selected\n' >&2; exit 1; }
if contains_pid "$PIDS" "$PROC_B"; then
  printf 'different-profile instance must not be selected\n' >&2
  exit 1
fi
if contains_pid "$PIDS" "$PROC_C"; then
  printf 'profile-prefix instance must not be selected (/a/b never matches /a/bc)\n' >&2
  exit 1
fi
pid_is_codex_executable "$PROC_A" || { printf 'exact-profile pid must verify as codex\n' >&2; exit 1; }
if pid_is_codex_executable "$PROC_B"; then
  printf 'different-profile pid must not verify as codex\n' >&2
  exit 1
fi

# stop_codex signals only the selected instance: the exact-profile process
# dies, the different-profile process must survive untouched.
stop_codex true
/bin/sleep 0.3
if /bin/kill -0 "$PROC_A" 2>/dev/null; then
  printf 'stop_codex must signal the exact-profile instance\n' >&2
  exit 1
fi
/bin/kill -0 "$PROC_B" 2>/dev/null \
  || { printf 'stop_codex must never signal a different-profile instance\n' >&2; exit 1; }
/bin/kill "$PROC_B" 2>/dev/null || true
PROC_B=""

# Without the variable the historical behaviour is unchanged: both sh-based
# probes verify and appear (other system processes may legitimately appear
# too, since plain exe identity is the only filter).
unset CODEX_DREAM_SKIN_USER_DATA_DIR
/bin/sh -c 'sleep 15' sh "--user-data-dir=$PROFILE" >/dev/null 2>&1 &
PROC_A=$!
/bin/sleep 0.3
pid_is_codex_executable "$PROC_A" \
  || { printf 'unset variable must keep the exe-only identity decision\n' >&2; exit 1; }
PIDS="$(codex_main_pids)"
contains_pid "$PIDS" "$PROC_A" \
  || { printf 'unset variable must keep selecting every exe-matching process\n' >&2; exit 1; }

printf 'profile filter tests passed\n'
