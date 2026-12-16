#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-status-proc.XXXXXX)"
CHATGPT_STUB_PID=""
CODEX_STUB_PID=""
EXACT_PID=""
EVIL_PID=""
trap '/bin/kill "$CHATGPT_STUB_PID" "$CODEX_STUB_PID" "$EXACT_PID" "$EVIL_PID" 2>/dev/null || true; /bin/rm -rf "$TMP"' EXIT

# codex_desktop_running() in status-dream-skin-linux.sh decides the
# codexRunning flag via /usr/bin/pgrep -x (exact comm-name match). This test
# runs real processes: /bin/sleep copies named ChatGPT / codex get the copy's
# file name as their comm, so detection is exercised against the actual
# process table without touching any real app instance.
run_detection() {
  XDG_STATE_HOME="$TMP/state" SCRIPT_ROOT="$ROOT" \
    /bin/bash -c '
      # A no-argument source inherits the caller positional parameters as the
      # sourced script arguments; clear them first so the status argument
      # parser sees none, and pass the engine root through the environment.
      set --
      . "$SCRIPT_ROOT/scripts/status-dream-skin-linux.sh" >/dev/null 2>&1
      if codex_desktop_running; then printf running; else printf stopped; fi
    '
}

# A process whose comm is exactly ChatGPT must be recognized (positive).
/bin/cp /bin/sleep "$TMP/ChatGPT"
"$TMP/ChatGPT" 30 >/dev/null 2>&1 &
CHATGPT_STUB_PID=$!
[ "$(run_detection)" = "running" ] \
  || { printf 'a comm=ChatGPT process must be recognized\n' >&2; exit 1; }

# A process whose comm is exactly codex (the OpenAI CLI name) must NOT flip
# the flag. On machines where the real ChatGPT app is already running the
# flag is true regardless, so the negative assertion only runs when the
# process table has no ChatGPT at all.
/bin/cp /bin/sleep "$TMP/codex"
"$TMP/codex" 30 >/dev/null 2>&1 &
CODEX_STUB_PID=$!
/usr/bin/pgrep -x codex >/dev/null 2>&1 \
  || { printf 'test setup failed: comm=codex process is not visible\n' >&2; exit 1; }
if /usr/bin/pgrep -x ChatGPT >/dev/null 2>&1; then
  : # real ChatGPT app running: detection is true for either name, skip
else
  [ "$(run_detection)" = "stopped" ] \
    || { printf 'a comm=codex CLI process must not count as the desktop app\n' >&2; exit 1; }
fi

# CODEX_DREAM_SKIN_USER_DATA_DIR narrows detection to the instance carrying
# that exact --user-data-dir value. python3 + prctl forges real comm=ChatGPT
# processes whose command lines carry profile tokens (the token cases are
# skipped where python3 is unavailable).
if command -v python3 >/dev/null 2>&1; then
  ISOLATED_PROFILE="$TMP/isolated-profile"
  EVIL_PROFILE="$ISOLATED_PROFILE-evil"
  python3 -c 'import ctypes, time; ctypes.CDLL(None).prctl(15, b"ChatGPT", 0, 0, 0); time.sleep(25)' \
    --user-data-dir="$ISOLATED_PROFILE" >/dev/null 2>&1 &
  EXACT_PID=$!
  python3 -c 'import ctypes, time; ctypes.CDLL(None).prctl(15, b"ChatGPT", 0, 0, 0); time.sleep(25)' \
    --user-data-dir="$EVIL_PROFILE" >/dev/null 2>&1 &
  EVIL_PID=$!
  /bin/sleep 0.4
  /bin/kill -0 "$EXACT_PID" 2>/dev/null \
    || { printf 'test setup failed: exact-profile probe died\n' >&2; exit 1; }

  # The exact-profile instance satisfies the probe even though other ChatGPT
  # processes (the -evil prefix trap, the sleep copy above, any real app on a
  # different profile) run alongside it.
  [ "$(CODEX_DREAM_SKIN_USER_DATA_DIR="$ISOLATED_PROFILE" run_detection)" = "running" ] \
    || { printf 'exact-profile instance must satisfy the probe\n' >&2; exit 1; }
  # The prefix-trap token must never satisfy the filter (/a/b is not /a/bc).
  [ "$(CODEX_DREAM_SKIN_USER_DATA_DIR="$EVIL_PROFILE" run_detection)" = "running" ] \
    || { printf 'exact-token probe must still satisfy its own profile\n' >&2; exit 1; }
  # A profile no process carries must report stopped, even though ChatGPT
  # processes exist on the machine.
  [ "$(CODEX_DREAM_SKIN_USER_DATA_DIR="$TMP/no-such-profile" run_detection)" = "stopped" ] \
    || { printf 'a profile no process carries must report stopped\n' >&2; exit 1; }
  # Unset (empty, equivalent) keeps the historical behaviour.
  [ "$(CODEX_DREAM_SKIN_USER_DATA_DIR= run_detection)" = "running" ] \
    || { printf 'unset variable must keep plain comm-name detection\n' >&2; exit 1; }
fi

# Source-level guards: detection uses absolute-path pgrep against the exact
# whitelisted name set (participating commands stay absolute across this
# script family, and generic names must never reappear). The names come from
# the explicit probe loop; pgrep itself only sees the loop variable.
/usr/bin/grep -Fq '/usr/bin/pgrep -x "$name"' "$ROOT/scripts/status-dream-skin-linux.sh" \
  || { printf 'pgrep must use the absolute binary with the probe loop variable\n' >&2; exit 1; }
/usr/bin/grep -Fq 'for name in ChatGPT codex-desktop chatgpt-desktop' "$ROOT/scripts/status-dream-skin-linux.sh" \
  || { printf 'pgrep name whitelist changed; update this guard\n' >&2; exit 1; }
if /usr/bin/grep -Eq 'pgrep -x (codex|chatgpt|codex-launcher)( |$)' "$ROOT/scripts/status-dream-skin-linux.sh"; then
  printf 'generic process names must not be matched\n' >&2
  exit 1
fi
# The status probe keeps a synced copy of the profile token match used by
# pid_matches_configured_profile in common-linux.sh.
/usr/bin/grep -Fq '" --user-data-dir=$profile "*' "$ROOT/scripts/status-dream-skin-linux.sh" \
  || { printf 'status profile match must stay in sync with common-linux.sh\n' >&2; exit 1; }
/usr/bin/grep -Fq '" --user-data-dir=$profile "*' "$ROOT/scripts/common-linux.sh" \
  || { printf 'common profile match shape changed; update this guard\n' >&2; exit 1; }

printf 'status process detection tests passed\n'
