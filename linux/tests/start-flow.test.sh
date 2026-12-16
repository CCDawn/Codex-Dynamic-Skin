#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
REAL_NODE="${NODE:-$(command -v node)}"
[ -x "$REAL_NODE" ] || { printf 'node was not found. Install nodejs (>= 22) first.\n' >&2; exit 1; }
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-start-flow.XXXXXX)"
APP_PID=""
INJECTOR_PID=""
cleanup() {
  [ -z "$APP_PID" ] || /bin/kill "$APP_PID" 2>/dev/null || true
  [ -z "$INJECTOR_PID" ] || /bin/kill "$INJECTOR_PID" 2>/dev/null || true
  /bin/rm -rf "$TMP"
}
trap cleanup EXIT

# Behaviour regression for the real deployment failure: the start flow calls
# activate_codex_window as plain statements under set -Eeuo pipefail. On
# machines without wmctrl and xdotool the helper returns 1 ("no raise tool"),
# which previously aborted the whole start via errexit AFTER the app and the
# injector had already launched: no state.json was written and the operation
# was recorded as failed even though the skin came up. The flow below stubs
# everything unrelated and runs the REAL start script end to end, with the
# real activate_codex_window implementation FORCED onto the no-tools path
# (see the `command` shadow below - the test must never depend on the host
# machine lacking wmctrl, and must never actually raise a window), and must
# reach the success branch: the "active on loopback port" line, exit 0, and
# a committed active state.json.

/usr/bin/mkdir -p "$TMP/scripts" "$TMP/state" "$TMP/codex-home"
/bin/cp /bin/sleep "$TMP/scripts/app-stub"
/usr/bin/printf '%s\n' '{"id":"stub-default","name":"Stub Default"}' \
  > "$TMP/state/codex-dream-skin-theme.json"
/usr/bin/mkdir -p "$TMP/state/codex-dream-skin/theme"
/bin/cp "$TMP/state/codex-dream-skin-theme.json" "$TMP/state/codex-dream-skin/theme/theme.json"
# Minimal valid config so the appearance sync runs the normal path and the
# flow output stays clean.
/usr/bin/printf '%s\n' '# codex config' > "$TMP/codex-home/config.toml"

# Trap tools: if the raise logic ever escapes the "no tools" shadow below and
# invokes wmctrl, this stub records it - the test asserts the log stays empty,
# so a raise can never steal focus on a developer machine.
/usr/bin/cat > "$TMP/scripts/wmctrl" <<'FAKE'
#!/bin/bash
/usr/bin/printf 'wmctrl %s\n' "$*" >> "$WMCTRL_LOG"
exit 0
FAKE
/bin/chmod 755 "$TMP/scripts/wmctrl"

# Node wrapper: injector invocations are stubbed (no real CDP endpoint in the
# test), everything else (state writers, theme-config) runs the real node.
/usr/bin/cat > "$TMP/scripts/node-wrapper" <<FAKE
#!/bin/bash
case "\$1" in
  *injector.mjs*)
    case "\${2:-}" in
      --watch) exec /bin/sleep 30 ;;
      *) exit 0 ;;
    esac ;;
  *) exec "$REAL_NODE" "\$@" ;;
esac
FAKE
/bin/chmod 755 "$TMP/scripts/node-wrapper"

# Copy of the start script with its common-linux.sh source line removed; the
# test sources common-linux.sh itself, overrides the unrelated flow pieces
# with stubs, and then runs the copy so the real implementation (including
# activate_codex_window with no raise tools) executes.
/usr/bin/grep -v 'common-linux.sh"' "$ROOT/scripts/start-dream-skin-linux.sh" \
  > "$TMP/scripts/start-under-test.sh"

FLOW_OUT="$(XDG_STATE_HOME="$TMP/state" CODEX_HOME="$TMP/codex-home" \
  STUB_DIR="$TMP/scripts" SCRIPTS="$ROOT/scripts" REAL_NODE="$REAL_NODE" \
  WMCTRL_LOG="$TMP/wmctrl-called.log" \
  PATH="$TMP/scripts:$PATH" \
  /bin/bash -c '
    set -Eeuo pipefail
    . "$SCRIPTS/common-linux.sh"

    # Force the "no raise tools" path deterministically: shadow `command` so
    # `command -v wmctrl` / xdotool fail while every other lookup keeps
    # working. The test must never depend on the host lacking the tools, and
    # must never actually raise a window (the PATH stub above would record
    # it; the assertions below require that log to stay empty).
    command() {
      if [ "${1:-}" = "-v" ] \
        && { [ "${2:-}" = "wmctrl" ] || [ "${2:-}" = "xdotool" ]; }; then
        return 127
      fi
      builtin command "$@"
    }

    # Unrelated flow pieces (the regression is only about errexit on the
    # window-raise call): stub them, keep everything else real.
    discover_codex_app() {
      CODEX_EXE="$STUB_DIR/app-stub"
      CODEX_VERSION="26.0.0"
      CODEX_PACKAGE="stub"
      CODEX_LAUNCH_KIND="deb"
      export CODEX_EXE CODEX_VERSION CODEX_PACKAGE CODEX_LAUNCH_KIND
    }
    ensure_node_runtime() {
      NODE="$STUB_DIR/node-wrapper"
      NODE_VERSION="v24.0.0"
      export NODE NODE_VERSION
    }
    ensure_first_run_theme() { :; }
    verify_codex_install() { :; }
    verified_cdp_endpoint() { return 1; }
    launch_codex_with_cdp() {
      /usr/bin/nohup "$CODEX_EXE" 30 >/dev/null 2>&1 &
      /usr/bin/printf "%s\n" "$!" > "$STUB_DIR/app.pid"
    }
    launch_injector_daemon() {
      /usr/bin/nohup "$NODE" "$INJECTOR" --watch --port "$1" --theme-dir "$THEME_DIR" \
        --animation-settings "$ANIMATION_SETTINGS_PATH" \
        --operation-state "$OPERATION_STATE_PATH" --operation-ack "$OPERATION_ACK_PATH" \
        >/dev/null 2>&1 &
      /usr/bin/printf "%s\n" "$!" > "$STUB_DIR/injector.pid"
      /usr/bin/printf "%s\n" "$!"
    }
    wait_for_cdp() { return 0; }

    . "$STUB_DIR/start-under-test.sh" --port 9477
  ')" && FLOW_RC=0 || FLOW_RC=$?

[ "$FLOW_RC" -eq 0 ] || { printf 'start flow failed (rc=%s):\n%s\n' "$FLOW_RC" "$FLOW_OUT" >&2; exit 1; }
case "$FLOW_OUT" in
  *"is active on loopback port 9477"*) ;;
  *) printf 'start flow did not reach the success branch:\n%s\n' "$FLOW_OUT" >&2; exit 1 ;;
esac

# Clean output: a valid CODEX_HOME config must let the appearance sync run
# its normal path - no Node stack, no warning in the flow output.
case "$FLOW_OUT" in
  *"Error:"*|*"Warning: could not sync"*)
    printf 'start flow leaked sync noise into its output:\n%s\n' "$FLOW_OUT" >&2
    exit 1
    ;;
esac

# Focus-safety assertion: the raise probe was forced onto the no-tools path,
# so the recorded wmctrl stub must never have been invoked.
[ ! -e "$TMP/wmctrl-called.log" ] \
  || { printf 'the test flow invoked wmctrl (focus theft): %s\n' "$(<"$TMP/wmctrl-called.log")" >&2; exit 1; }

STATE_FILE="$TMP/state/codex-dream-skin/state.json"
[ -f "$STATE_FILE" ] || { printf 'start flow did not commit state.json\n' >&2; exit 1; }
/usr/bin/grep -Fq '"session": "active"' "$STATE_FILE" \
  || { printf 'state.json session is not active: %s\n' "$(<"$STATE_FILE")" >&2; exit 1; }
/usr/bin/grep -Fq '"status": "success"' "$TMP/state/codex-dream-skin/operation-state.json" \
  || { printf 'operation state was not recorded as success\n' >&2; exit 1; }

APP_PID="$(/bin/cat "$TMP/scripts/app.pid" 2>/dev/null || true)"
INJECTOR_PID="$(/bin/cat "$TMP/scripts/injector.pid" 2>/dev/null || true)"

# Source guard: the window-raise calls must keep their "|| true" (no raise
# tool returns 1 and would abort the flow under errexit), and no bare
# activate_codex_window statement may reappear.
GUARDS="$(/usr/bin/grep -c 'activate_codex_window || true' "$ROOT/scripts/start-dream-skin-linux.sh")"
[ "$GUARDS" -ge 2 ] \
  || { printf 'expected both activate_codex_window call sites to keep "|| true"\n' >&2; exit 1; }
if /usr/bin/grep -Eq '^[[:space:]]*activate_codex_window[[:space:]]*$' "$ROOT/scripts/start-dream-skin-linux.sh"; then
  printf 'bare activate_codex_window call aborts start under errexit\n' >&2
  exit 1
fi

printf 'start flow tests passed\n'
