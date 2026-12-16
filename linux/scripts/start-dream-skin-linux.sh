#!/bin/bash

# Apply the Dream Skin and launch the official desktop app with a loopback
# CDP endpoint. Safe to run non-interactively (SSH, systemd --user): stdin is
# never required. The restart consent prompt only appears on an interactive
# terminal; non-interactive callers that need a restart pass
# --restart-existing explicitly, otherwise the run fails closed with a clear
# message.
#
# Environment taken from the caller (never invented here):
#   DISPLAY / XAUTHORITY / WAYLAND_DISPLAY / XDG_SESSION_TYPE
#       Display server selection; ozone platform follows XDG_SESSION_TYPE
#       (x11 is the default). Missing display variables fail fast on launch
#       with one clear error.
#   CODEX_HOME
#       Codex data directory the skin reads/writes (config.toml); unset
#       means ~/.codex. Forwarded unchanged to the app.
#   CODEX_DREAM_SKIN_USER_DATA_DIR (optional)
#       Forwarded to the app as --user-data-dir. The official desktop app
#       only honors user-data-dir from the command line, so this is the only
#       way to give a custom Chromium profile a non-interactive launch.
#   CODEX_DREAM_SKIN_BRING_TO_FRONT (optional)
#       Passed through unchanged; the injector layer decides whether the
#       window may be raised (default: never steal focus).
#
# systemd --user unit sketches (paths assume the deb layout):
#   # one-shot apply, then exit:
#   [Service]
#   Type=oneshot
#   Environment=CODEX_HOME=%h/.local/share/codex-desktop-skin/codex-home
#   Environment=CODEX_DREAM_SKIN_USER_DATA_DIR=%h/.local/share/codex-desktop-skin/chromium-profile
#   ExecStart=%E/systemd/scripts/start-dream-skin-linux.sh
#   # long-lived injector instead of a one-shot:
#   #   Type=simple
#   #   ExecStart=%E/.../start-dream-skin-linux.sh --foreground-injector
# Inside a graphical login the user@.service session provides DISPLAY/
# WAYLAND_DISPLAY/XAUTHORITY/XDG_SESSION_TYPE automatically; SSH runs must
# export them (and XAUTHORITY) explicitly.

set -Eeuo pipefail
. "$(cd "$(dirname "$0")" && pwd -P)/common-linux.sh"
OPERATION_TOKEN=""
OPERATION_FINISHED="false"
VERIFY_OUTPUT=""

# Linux: Codex is launched directly by this script; there is no LaunchServices
# activation step, but activate_codex_window (linux-launch.sh) raises the
# window with wmctrl/xdotool before verification when either tool exists:
# the injector no longer brings windows to front by default, so a hidden
# window would otherwise fail the visibility verification closed.

record_start_exit() {
  local code="$1"
  local line="$2"
  local current_session=""
  [ -z "${VERIFY_OUTPUT:-}" ] || /bin/rm -f "$VERIFY_OUTPUT"
  [ "$code" -ne 0 ] || return 0
  [ "$OPERATION_FINISHED" != "true" ] || return 0
  [ -n "${OPERATION_TOKEN:-}" ] || return 0
  ensure_state_root 2>/dev/null || true
  if [ -f "$STATE_PATH" ] && [ -n "${NODE:-}" ]; then
    current_session="$(state_field session 2>/dev/null || true)"
    [ "$current_session" != "applying" ] || mark_state_stale 2>/dev/null || true
  fi
  printf '%s exit=%s line=%s\n' "$(/bin/date -u '+%Y-%m-%dT%H:%M:%SZ')" "$code" "$line" \
    >> "$START_ERROR_LOG" 2>/dev/null || true
  write_operation_state failed "$(dreamskin_text apply_unconfirmed)" "${OPERATION_TOKEN:-}" 2>/dev/null || true
  finish_client_operation "${PORT:-$SKIN_DEFAULT_PORT}" error "$(dreamskin_text apply_unconfirmed)" \
    "$OPERATION_TOKEN" 1500 >/dev/null 2>&1 || true
  printf 'ChatGPT Dream Skin: start failed at line %s (exit %s). See %s\n' "$line" "$code" "$START_ERROR_LOG" >&2
}
trap 'code=$?; record_start_exit "$code" "$LINENO"' EXIT

PORT="$SKIN_DEFAULT_PORT"
PORT_EXPLICIT="false"
RESTART_EXISTING="false"
PROMPT_RESTART="false"
FOREGROUND_INJECTOR="false"
ALLOW_UNSIGNED="false"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; PORT_EXPLICIT="true"; shift 2 ;;
    --restart-existing) RESTART_EXISTING="true"; shift ;;
    --prompt-restart) PROMPT_RESTART="true"; shift ;;
    --foreground-injector) FOREGROUND_INJECTOR="true"; shift ;;
    --allow-unsigned) ALLOW_UNSIGNED="true"; shift ;;
    --renderer) case "${2:-}" in wayland|x11) CODEX_RENDERER="$2"; export CODEX_RENDERER ;; *) fail "Unknown renderer: ${2:-}" ;; esac; shift 2 ;;
    *) fail "Unknown start argument: $1" ;;
  esac
done
case "$PORT" in ''|*[!0-9]*) fail "Invalid port: $PORT" ;; esac
[ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || fail "Port must be between 1024 and 65535."

ensure_state_root
# Deb installs seed no bundled presets at install time (postinst runs as root
# and must not write into the user's state tree), so the first start lazily
# seeds the theme library and stages the default preset. Idempotent: skips
# when bundled presets are already present and never touches custom-* packs.
ensure_first_run_theme
if [ "$FOREGROUND_INJECTOR" != "true" ]; then
  OPERATION_TOKEN="$(new_operation_token)"
  write_operation_state applying "$(dreamskin_text applying_skin)" "$OPERATION_TOKEN" \
    || fail "Could not publish the apply operation state."
fi
discover_codex_app
# Linux has no bundled signed Node inside the app; the system Node (>= 22)
# resolved here is the runtime used for the injector and state helpers.
ensure_node_runtime

# --allow-unsigned records a one-time approval for the exact discovered
# AppImage/binary executable so the install verification below can pass. It
# only applies to the appimage|binary launch kinds: deb installs are verified
# via dpkg integrity + official apt origin instead, so the flag is a no-op
# there. The record runs after discovery resolved CODEX_EXE and before
# verify_codex_install; discovery fails closed on a missing executable, and
# record_appimage_approval fails closed if the file cannot be hashed.
if [ "$ALLOW_UNSIGNED" = "true" ]; then
  case "${CODEX_LAUNCH_KIND:-}" in
    appimage|binary) record_appimage_approval ;;
  esac
fi

if [ "$PORT_EXPLICIT" = "false" ] && [ -f "$STATE_PATH" ]; then
  saved_port="$(state_field port)" || fail "Could not read the existing state port."
  [ -n "$saved_port" ] && PORT="$saved_port"
fi

DEBUG_READY="false"
if verified_cdp_endpoint "$PORT"; then DEBUG_READY="true"; fi

if [ "$DEBUG_READY" = "true" ] && [ -n "$OPERATION_TOKEN" ]; then
  begin_client_operation "$PORT" apply 3000 "$OPERATION_TOKEN" >/dev/null 2>&1 || true
fi

# A connected renderer can show progress before the install check. Before this
# script launches or restarts Codex, verify the complete install. Linux has a
# single verification mode (dpkg integrity + OpenAI repo, or a recorded
# AppImage/binary approval), so the macOS deep/quick split does not apply.
verify_codex_install

if codex_is_running && [ "$DEBUG_READY" = "false" ]; then
  if [ "$PROMPT_RESTART" = "true" ] && [ "$RESTART_EXISTING" = "false" ]; then
    # Restart consent gate: a force-kill restart must be confirmed by the
    # user at the time it happens. --restart-existing is the documented
    # explicit bypass; a non-interactive caller cannot silently restart.
    if [ ! -t 0 ]; then
      fail "Interactive confirmation is required; pass --restart-existing to force a restart."
    fi
    printf '%s [y/N] ' "$(dreamskin_text restart_prompt)"
    read -r reply || reply="n"
    case "$reply" in
      y|Y|yes|YES) RESTART_EXISTING="true" ;;
      *)
        [ -n "${OPERATION_TOKEN:-}" ] && write_operation_state cancelled "$(dreamskin_text cancelled_unchanged)" "$OPERATION_TOKEN" 2>/dev/null || true
        finish_client_operation "$PORT" cancelled "$(dreamskin_text cancelled_unchanged)" \
          "$OPERATION_TOKEN" 1500 >/dev/null 2>&1 || true
        OPERATION_FINISHED="true"
        printf '%s\n' "$(dreamskin_text cancelled_unchanged)"
        exit 0
        ;;
    esac
  fi
  [ "$RESTART_EXISTING" = "true" ] || fail "ChatGPT is already running without the verified skin CDP endpoint. Close it first or pass --restart-existing."
  stop_codex true
fi

if [ -f "$STATE_PATH" ]; then
  # Fail-closed with the specific reason: a damaged state file must not
  # surface only as a generic "start failed at line N".
  stop_recorded_injector \
    || fail "Could not stop the previously recorded injector; the recorded state was preserved. See $INJECTOR_ERROR_LOG and $STATE_PATH"
fi

INJECTOR_PID=""
if [ "$DEBUG_READY" = "false" ]; then
  # Codex is closed on this path (never started, or stopped just above), so it
  # is safe to sync the appearanceTheme pin to the staged theme before launch.
  # Best-effort: a config we refuse to rewrite should not block starting, and
  # the raw Node stack (e.g. a missing config.toml on a first launch) must not
  # leak into the output - the friendly warning below is the whole message.
  if ! sync_appearance_pin >/dev/null 2>&1; then
    printf 'Warning: could not sync Codex appearanceTheme to the active theme; native menus may keep the previous appearance.\n' >&2
  fi
  PORT="$(select_available_port "$PORT")"
  printf 'Launching ChatGPT with skin debug port %s…\n' "$PORT" >&2
  launch_codex_with_cdp "$PORT"
  # Start probing immediately instead of waiting for the native window to finish loading.
  if [ "$FOREGROUND_INJECTOR" != "true" ]; then
    INJECTOR_PID="$(launch_injector_daemon "$PORT")"
  fi
  if ! wait_for_cdp "$PORT"; then
    [ -z "$INJECTOR_PID" ] || /bin/kill -TERM "$INJECTOR_PID" 2>/dev/null || true
    fail "ChatGPT did not expose a verified loopback CDP endpoint on port $PORT within 45 seconds. See $APP_LOG and $APP_ERROR_LOG"
  fi
fi

# macOS used LaunchServices activation here to reach the already-running,
# identity-bound App. Linux raises the window best-effort instead: with no
# wmctrl/xdotool installed the helper returns 1 to signal "no raise tool",
# which must never abort the start flow under errexit.
activate_codex_window || true

if [ "$FOREGROUND_INJECTOR" = "true" ]; then
  exec "$NODE" "$INJECTOR" --watch --port "$PORT" --theme-dir "$THEME_DIR" \
    --animation-settings "$ANIMATION_SETTINGS_PATH" \
    --operation-state "$OPERATION_STATE_PATH" --operation-ack "$OPERATION_ACK_PATH"
fi

if [ -z "$INJECTOR_PID" ]; then
  INJECTOR_PID="$(launch_injector_daemon "$PORT")"
fi
/bin/sleep 0.15
/bin/kill -0 "$INJECTOR_PID" 2>/dev/null || fail "The injector exited during startup. See $INJECTOR_ERROR_LOG"
INJECTOR_STARTED_AT="$(process_started_at "$INJECTOR_PID")"
[ -n "$INJECTOR_STARTED_AT" ] || fail "Could not record the injector process start time."
CODEX_PID="$(first_codex_pid)"
write_state "$PORT" "$INJECTOR_PID" "$INJECTOR_STARTED_AT" "$CODEX_PID"

# Commit active only after the renderer, exact theme, and payload revision verify.
VERIFY_OUTPUT="$(/usr/bin/mktemp "${TMPDIR:-/tmp}/dream-skin-verify.XXXXXX")"
/bin/chmod 600 "$VERIFY_OUTPUT"
cleanup_verify_output() {
  [ -z "${VERIFY_OUTPUT:-}" ] || /bin/rm -f "$VERIFY_OUTPUT"
  VERIFY_OUTPUT=""
}
if "$NODE" "$INJECTOR" --verify --port "$PORT" --theme-dir "$THEME_DIR" --animation-settings "$ANIMATION_SETTINGS_PATH" --timeout-ms 20000 >"$VERIFY_OUTPUT" 2>/dev/null; then
  verify_code=0
else
  verify_code=$?
fi
if [ "$verify_code" -ne 0 ]; then
  # A slow App startup may register its reopen handler after CDP. Raise the
  # window once more before the final force-inject and verification pass
  # (|| true: no raise tool must not abort the start flow under errexit).
  activate_codex_window || true
  if [ -n "$OPERATION_TOKEN" ]; then
    "$NODE" "$INJECTOR" --once --port "$PORT" --theme-dir "$THEME_DIR" --animation-settings "$ANIMATION_SETTINGS_PATH" --timeout-ms 15000 \
      --operation-token "$OPERATION_TOKEN" >/dev/null 2>&1 || true
  else
    "$NODE" "$INJECTOR" --once --port "$PORT" --theme-dir "$THEME_DIR" --animation-settings "$ANIMATION_SETTINGS_PATH" --timeout-ms 15000 >/dev/null 2>&1 || true
  fi
  if "$NODE" "$INJECTOR" --verify --port "$PORT" --theme-dir "$THEME_DIR" --animation-settings "$ANIMATION_SETTINGS_PATH" --timeout-ms 12000 >"$VERIFY_OUTPUT" 2>/dev/null; then
    verify_code=0
  else
    verify_code=$?
  fi
fi
if [ "$verify_code" -ne 0 ]; then
  # Verify the PID/path/start-time tuple before changing state. If the watcher
  # cannot be stopped safely, preserve the state as evidence and fail closed.
  # The injector refuses to raise a hidden window unless explicitly allowed,
  # so the most common cause is a minimized or fully covered ChatGPT window.
  VERIFY_HINT=""
  if [ "${CODEX_DREAM_SKIN_BRING_TO_FRONT:-}" != "1" ]; then
    VERIFY_HINT=" The ChatGPT window must be visible for verification: show it and rerun, or set CODEX_DREAM_SKIN_BRING_TO_FRONT=1 to let the injector raise it."
  fi
  if ! stop_recorded_injector; then
    cleanup_verify_output
    fail "Injection verification failed and the recorded injector could not be stopped safely; state was preserved. See $INJECTOR_ERROR_LOG.$VERIFY_HINT"
  fi
  mark_state_stale || true
  cleanup_verify_output
  fail "Injection verification failed. The injector was stopped; see $INJECTOR_ERROR_LOG.$VERIFY_HINT"
fi
cleanup_verify_output

mark_state_active || fail "Could not commit the verified active skin state."
write_operation_state success "$(dreamskin_text skin_applied)" "$OPERATION_TOKEN" \
  || fail "Could not publish the completed apply state."
OPERATION_FINISHED="true"
printf 'ChatGPT Dream Skin %s is active on loopback port %s.\n' "$SKIN_VERSION" "$PORT"
