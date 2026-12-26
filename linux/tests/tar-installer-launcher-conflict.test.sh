#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-launcher-conflict.XXXXXX)"
trap '/bin/rm -rf "$TMP"' EXIT

TEST_HOME="$TMP/home"
XDG_STATE_HOME="$TMP/state"
XDG_CONFIG_HOME="$TMP/config"
XDG_DATA_HOME="$TMP/data"
CODEX_HOME="$TMP/codex"
export HOME="$TEST_HOME"
export XDG_STATE_HOME XDG_CONFIG_HOME XDG_DATA_HOME CODEX_HOME
/usr/bin/mkdir -p "$TEST_HOME/.local/bin" "$TEST_HOME/.codex" "$CODEX_HOME" "$TMP/scripts" "$TMP/bin"

REAL_NODE="${NODE:-$(command -v node)}"
[ -x "$REAL_NODE" ] || { printf 'node was not found\n' >&2; exit 1; }

/bin/cp "$ROOT/scripts/install-dream-skin-linux.sh" "$TMP/scripts/"
/usr/bin/printf '%s\n' '#!/bin/bash' > "$TMP/scripts/dreamskin.sh"
/bin/chmod 755 "$TMP/scripts/dreamskin.sh"

/usr/bin/cat > "$TMP/scripts/common-linux.sh" <<'STUB'
SKIN_DEFAULT_PORT=9335
SKIN_VERSION="0.0.0-test"
PROJECT_ROOT="$DREAMSKIN_TEST_ROOT"
SCRIPT_DIR="$DREAMSKIN_TEST_SCRIPTS"
INSTALL_ROOT="$HOME/.local/share/codex-dream-skin"
STATE_ROOT="$XDG_STATE_HOME/codex-dream-skin"
THEME_DIR="$STATE_ROOT/theme"
CONFIG_PATH="$CODEX_HOME/config.toml"
INJECTOR="$DREAMSKIN_TEST_ROOT/injector.mjs"
NODE="$DREAMSKIN_TEST_NODE"
NODE_VERSION="v22.0.0-test"
fail() { printf 'installer test: %s\n' "$*" >&2; exit 1; }
discover_codex_app() { CODEX_EXE="/usr/bin/true"; CODEX_VERSION="26.0.0-test"; }
require_linux_runtime() { :; }
codex_is_running() { return 1; }
ensure_state_root() { /bin/mkdir -p "$STATE_ROOT"; }
ensure_first_run_theme() { :; }
deploy_tree_with_fallback() { :; }
sync_appearance_pin() { :; }
STUB
/usr/bin/cat > "$TMP/scripts/desktop-entry-linux.sh" <<'STUB'
desktop_exec_arg() { /usr/bin/printf '"%s"' "$1"; }
STUB
/usr/bin/cat > "$TMP/injector.mjs" <<'STUB'
process.exit(0);
STUB
/usr/bin/printf '%s\n' '[desktop]' 'appearanceTheme = "system"' > "$CODEX_HOME/config.toml"
/usr/bin/mkdir -p "$XDG_STATE_HOME/codex-dream-skin/theme"
/usr/bin/printf '%s\n' '{"id":"custom-test","name":"Test"}' \
  > "$XDG_STATE_HOME/codex-dream-skin/theme/theme.json"

/usr/bin/cat > "$TMP/bin/xdg-mime" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >> "$DREAMSKIN_XDG_LOG"
exit 0
STUB
/usr/bin/cat > "$TMP/bin/update-desktop-database" <<'STUB'
#!/bin/bash
exit 0
STUB
/bin/chmod 755 "$TMP/bin/xdg-mime" "$TMP/bin/update-desktop-database"

run_installer() {
  PATH="$TMP/bin:$PATH" \
  DREAMSKIN_TEST_ROOT="$TMP" \
  DREAMSKIN_TEST_SCRIPTS="$TMP/scripts" \
  DREAMSKIN_TEST_NODE="$REAL_NODE" \
  DREAMSKIN_XDG_LOG="$TMP/xdg.log" \
  /bin/bash "$TMP/scripts/install-dream-skin-linux.sh" --in-place --no-launch --port 9511
}

USER_CMD="$TEST_HOME/.local/bin/dreamskin"
USER_CMD_EXPECTED="$TMP/user-dreamskin.expected"
/usr/bin/printf '%s\n' '#!/bin/sh' 'echo USER_OWNED_COMMAND' > "$USER_CMD"
/bin/chmod 700 "$USER_CMD"
/bin/cp "$USER_CMD" "$USER_CMD_EXPECTED"

out="$(run_installer 2>&1)"
/usr/bin/cmp -s "$USER_CMD" "$USER_CMD_EXPECTED" \
  || { printf 'installer overwrote an ordinary same-name command\n' >&2; exit 1; }
/usr/bin/grep -Fq 'left the existing file unchanged' <<< "$out" \
  || { printf 'installer did not explain that the existing command was preserved\n' >&2; exit 1; }
/usr/bin/grep -Fq "Run \"$TMP/scripts/dreamskin.sh\"" <<< "$out" \
  || { printf 'installer did not point to the usable script entry\n' >&2; exit 1; }
if /usr/bin/grep -Fq 'Run "dreamskin" from a terminal' <<< "$out"; then
  printf 'installer falsely advised running the conflicting command\n' >&2
  exit 1
fi

/bin/rm -f "$USER_CMD"
/bin/ln -s "$TMP/old-target" "$USER_CMD"
out="$(run_installer 2>&1)"
[ -L "$USER_CMD" ] && [ "$(/usr/bin/readlink "$USER_CMD")" = "$TMP/scripts/dreamskin.sh" ] \
  || { printf 'installer did not refresh a managed symlink\n' >&2; exit 1; }
/usr/bin/grep -Fq 'Run "dreamskin" from a terminal' <<< "$out" \
  || { printf 'installer stopped advertising dreamskin after linking it\n' >&2; exit 1; }

printf 'tar installer launcher conflict tests passed\n'
