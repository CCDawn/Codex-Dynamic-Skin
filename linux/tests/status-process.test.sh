#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-status-proc.XXXXXX)"
trap '/bin/rm -rf "$TMP"' EXIT

# codex_desktop_running() in status-dream-skin-linux.sh decides the
# codexRunning flag. It must recognize the official chatgpt deb's process
# name (ChatGPT) plus legacy package names, and must NOT match the generic
# names: "codex" is the OpenAI CLI process name (a long-running CLI would
# otherwise falsely report the desktop app as running), and interpreted
# launchers never keep their own comm name. pgrep resolves through PATH, so
# a stub keeps this hermetic regardless of what runs on the test machine.
/usr/bin/mkdir -p "$TMP/bin"
/usr/bin/cat > "$TMP/bin/pgrep" <<'FAKE'
#!/bin/bash
# pgrep -x NAME form: $1 is -x, $2 is the exact name to match.
[ "${2:-}" = "${PGREP_FAKE_MATCH:-__none__}" ]
FAKE
/bin/chmod 755 "$TMP/bin/pgrep"

run_detection() {
  PATH="$TMP/bin:$PATH" PGREP_FAKE_MATCH="$1" XDG_STATE_HOME="$TMP/state" \
    SCRIPT_ROOT="$ROOT" \
    /bin/bash -c '
      # A no-argument source inherits the caller positional parameters as the
      # sourced script arguments; clear them first so the status argument
      # parser sees none, and pass the engine root through the environment.
      set --
      . "$SCRIPT_ROOT/scripts/status-dream-skin-linux.sh" >/dev/null 2>&1
      if codex_desktop_running; then printf running; else printf stopped; fi
    '
}

[ "$(run_detection ChatGPT)" = "running" ] || { printf 'official ChatGPT process name must be recognized\n' >&2; exit 1; }
[ "$(run_detection codex-desktop)" = "running" ] || { printf 'legacy codex-desktop name must be recognized\n' >&2; exit 1; }
[ "$(run_detection chatgpt-desktop)" = "running" ] || { printf 'legacy chatgpt-desktop name must be recognized\n' >&2; exit 1; }
[ "$(run_detection codex)" = "stopped" ] || { printf 'generic codex name (CLI collision) must not count as the desktop app\n' >&2; exit 1; }
[ "$(run_detection chatgpt)" = "stopped" ] || { printf 'generic chatgpt launcher name must not count as the desktop app\n' >&2; exit 1; }
[ "$(run_detection codex-launcher)" = "stopped" ] || { printf 'launcher script name must not count as the desktop app\n' >&2; exit 1; }
[ "$(run_detection __none__)" = "stopped" ]

# Source-level guard: nothing else in the script may reintroduce generic
# name matching for kill/attribution decisions.
if /usr/bin/grep -Eq '/usr/bin/pgrep' "$ROOT/scripts/status-dream-skin-linux.sh"; then
  printf 'status must resolve pgrep through PATH (stub-able), not an absolute path\n' >&2
  exit 1
fi

printf 'status process detection tests passed\n'
