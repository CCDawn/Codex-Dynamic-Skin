#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-status-proc.XXXXXX)"
CHATGPT_STUB_PID=""
CODEX_STUB_PID=""
trap '/bin/kill "$CHATGPT_STUB_PID" "$CODEX_STUB_PID" 2>/dev/null || true; /bin/rm -rf "$TMP"' EXIT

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

# Source-level guards: detection uses absolute-path pgrep with exactly the
# whitelisted names (participating commands stay absolute across this script
# family, and generic names must never reappear).
if /usr/bin/grep -Eq 'pgrep -x (codex|chatgpt|codex-launcher)( |$)' "$ROOT/scripts/status-dream-skin-linux.sh"; then
  printf 'generic process names must not be matched\n' >&2
  exit 1
fi
PGREP_NAMES="$(LC_ALL=C /usr/bin/grep -o '/usr/bin/pgrep -x [A-Za-z-]*' "$ROOT/scripts/status-dream-skin-linux.sh" \
  | /usr/bin/awk '{print $NF}' | /usr/bin/sort | /usr/bin/tr '\n' ' ')"
[ "$PGREP_NAMES" = "ChatGPT chatgpt-desktop codex-desktop " ] \
  || { printf 'unexpected pgrep name whitelist: %s\n' "$PGREP_NAMES" >&2; exit 1; }

printf 'status process detection tests passed\n'
