#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-theme-menu.XXXXXX)"
trap '/bin/rm -rf "$TMP"' EXIT

TEST_HOME="$TMP/home"
TEST_STATE="$TMP/state"
XDG_CONFIG_HOME="$TMP/config"
XDG_DATA_HOME="$TMP/data"
CODEX_HOME="$TMP/codex"
export HOME="$TEST_HOME"
export XDG_STATE_HOME="$TEST_STATE"
export XDG_CONFIG_HOME XDG_DATA_HOME CODEX_HOME
/usr/bin/mkdir -p "$TEST_HOME" "$TEST_STATE" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$CODEX_HOME"

ENGINE="$TMP/engine"
/usr/bin/mkdir -p "$ENGINE/scripts"
/bin/cp "$ROOT"/scripts/*.sh "$ENGINE/scripts/"

/usr/bin/cat > "$ENGINE/scripts/switch-theme-linux.sh" <<'STUB'
#!/bin/bash
printf 'CALL switch-theme-linux.sh %s\n' "$*" >> "$DREAMSKIN_CALL_LOG"
printf 'CALL switch-theme-linux.sh %s\n' "$*"
STUB
/usr/bin/cat > "$ENGINE/scripts/start-dream-skin-linux.sh" <<'STUB'
#!/bin/bash
printf 'CALL start-dream-skin-linux.sh %s\n' "$*" >> "$DREAMSKIN_CALL_LOG"
printf 'CALL start-dream-skin-linux.sh %s\n' "$*"
STUB
/bin/chmod 755 "$ENGINE/scripts/switch-theme-linux.sh" "$ENGINE/scripts/start-dream-skin-linux.sh"

THEMES="$TEST_STATE/codex-dream-skin/themes"
/usr/bin/mkdir -p "$THEMES/demo-a" "$THEMES/demo.b"
/usr/bin/printf '%s\n' '{"id":"demo-a","name":"Demo A"}' \
  > "$THEMES/demo-a/theme.json"
/usr/bin/printf '%s\n' '{"id":"demo.b","name":"Demo B"}' \
  > "$THEMES/demo.b/theme.json"
CALL_LOG="$TMP/calls.log"

run_menu() {
  local input="$1"
  local state_root="$2"
  : > "$CALL_LOG"
  printf '%b' "$input" | \
    XDG_STATE_HOME="$state_root" DREAMSKIN_CALL_LOG="$CALL_LOG" \
    /bin/bash -c 'source "$1/scripts/dreamskin.sh" --self-test-source; menu_loop' _ "$ENGINE" 2>&1
}

out="$(run_menu '5\n2\n0\n' "$TEST_STATE")"
/usr/bin/grep -Fq ' 1  demo-a  Demo A' <<< "$out" \
  || { printf 'numbered theme list missing first entry\n' >&2; exit 1; }
/usr/bin/grep -Fq ' 2  demo.b  Demo B' <<< "$out" \
  || { printf 'numbered theme list missing second entry\n' >&2; exit 1; }
/usr/bin/grep -Fq ' 0  返回' <<< "$out" \
  || { printf 'theme picker missing cancel entry\n' >&2; exit 1; }
[ "$(/usr/bin/cat "$CALL_LOG")" = 'CALL switch-theme-linux.sh --id demo.b' ] \
  || { printf 'menu selection did not invoke exactly one theme switch: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

out="$(run_menu '5\n1\n0\n' "$TEST_STATE")"
[ "$(/usr/bin/cat "$CALL_LOG")" = 'CALL switch-theme-linux.sh --id demo-a' ] \
  || { printf 'menu selection did not invoke the first saved theme: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

out="$(run_menu '5\n0\n0\n' "$TEST_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'theme picker cancel still invoked a script: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

out="$(run_menu '5\nabc\n0\n' "$TEST_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'non-numeric theme selection invoked a script\n' >&2; exit 1; }
/usr/bin/grep -Fq '无效选择：abc' <<< "$out" \
  || { printf 'non-numeric theme selection did not report invalid input\n' >&2; exit 1; }

out="$(run_menu '5\n3\n0\n' "$TEST_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'out-of-range theme selection invoked a script\n' >&2; exit 1; }
/usr/bin/grep -Fq '无效选择：3' <<< "$out" \
  || { printf 'out-of-range theme selection did not report invalid input\n' >&2; exit 1; }

EMPTY_STATE="$TMP/empty-state"
/usr/bin/mkdir -p "$EMPTY_STATE"
out="$(run_menu '5\n0\n' "$EMPTY_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'empty theme list invoked a script\n' >&2; exit 1; }
/usr/bin/grep -Fq '还没有已保存的主题' <<< "$out" \
  || { printf 'empty theme list did not explain that there are no themes\n' >&2; exit 1; }

: > "$CALL_LOG"
out="$(XDG_STATE_HOME="$TEST_STATE" DREAMSKIN_CALL_LOG="$CALL_LOG" \
  /bin/bash "$ENGINE/scripts/dreamskin.sh" theme list 2>&1)"
/usr/bin/grep -Fq ' demo-a  Demo A' <<< "$out" \
  || { printf 'theme list CLI no longer lists saved themes\n' >&2; exit 1; }
[ ! -s "$CALL_LOG" ] \
  || { printf 'theme list CLI invoked a switch or launch script\n' >&2; exit 1; }

out="$(XDG_STATE_HOME="$TEST_STATE" DREAMSKIN_CALL_LOG="$CALL_LOG" \
  /bin/bash "$ENGINE/scripts/dreamskin.sh" theme apply demo-a 2>&1)"
[ "$(/usr/bin/cat "$CALL_LOG")" = 'CALL switch-theme-linux.sh --id demo-a' ] \
  || { printf 'theme apply must delegate once to switch-theme without an extra launch: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

printf 'theme menu tests passed\n'
