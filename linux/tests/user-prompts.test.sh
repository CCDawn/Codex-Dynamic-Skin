#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-prompts.XXXXXX)"
trap '/bin/rm -rf "$TMP"' EXIT

# Real-deployment regression: alert_user invoked zenity --info whenever the
# tool existed, so a modal dialog popped up on the machine's physical display
# for an SSH-initiated run and blocked the whole flow until someone clicked.
# Without a terminal on stdin, user prompts must never open a dialog: they
# fall back to notify-send (best-effort) plus a stderr line. Interactive
# terminal runs keep the dialog.

/usr/bin/mkdir -p "$TMP/bin"
/usr/bin/cat > "$TMP/bin/zenity" <<'FAKE'
#!/bin/bash
# A dialog that would block forever if it were ever shown.
/usr/bin/printf 'zenity: %s\n' "$*" >> "$PROMPT_LOG"
exec /bin/sleep 30
FAKE
/usr/bin/cat > "$TMP/bin/notify-send" <<'FAKE'
#!/bin/bash
/usr/bin/printf 'notify-send: %s\n' "$*" >> "$PROMPT_LOG"
exit 0
FAKE
/bin/chmod 755 "$TMP/bin/zenity" "$TMP/bin/notify-send"

run_alert() {
  PATH="$TMP/bin:$PATH" PROMPT_LOG="$TMP/prompts.log" XDG_STATE_HOME="$TMP/state" \
    SCRIPTS="$ROOT/scripts" \
    /bin/bash -c '
      . "$SCRIPTS/common-linux.sh"
      alert_user "dialog message"
    ' </dev/null 2>&1
}

# Non-interactive (stdin redirected from /dev/null): no dialog, notification
# fallback, stderr line, prompt returns immediately.
ALERT_OUT="$(run_alert)"
case "$ALERT_OUT" in
  *"Dream Skin: dialog message"*) ;;
  *) printf 'alert_user must print the message to stderr when non-interactive\n' >&2; exit 1 ;;
esac
[ -f "$TMP/prompts.log" ] || { printf 'notify-send fallback was not used\n' >&2; exit 1; }
/usr/bin/grep -Fq 'notify-send:' "$TMP/prompts.log" \
  || { printf 'notify-send fallback was not used\n' >&2; exit 1; }
if /usr/bin/grep -q '^zenity:' "$TMP/prompts.log"; then
  printf 'zenity must not be invoked without a terminal\n' >&2
  exit 1
fi

# Source guard: the dialog branch stays gated on the interactive-terminal
# check, exactly like the community consent helper.
/usr/bin/grep -Fq 'if [ -t 0 ] && command -v zenity' "$ROOT/scripts/common-linux.sh" \
  || { printf 'alert_user dialog branch must require a terminal on stdin\n' >&2; exit 1; }

# notify_user never opens dialogs at all (notification + stderr only).
if /usr/bin/grep -A 8 '^notify_user()' "$ROOT/scripts/common-linux.sh" | /usr/bin/grep -q 'zenity'; then
  printf 'notify_user must not use zenity\n' >&2
  exit 1
fi

printf 'user prompt tests passed\n'
