#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
# Isolate the shared state tree: sourcing the engine and running its menu
# must never touch the real ~/.local/state tree.
XDG_STATE_HOME="$(/usr/bin/mktemp -d /tmp/dreamskin-dispatch-state.XXXXXX)"
export XDG_STATE_HOME
# Guard the state tree before anything can fail: the later traps below
# replace this one (and keep including the directory), but a failure between
# here and there must not leak the temp state tree into /tmp.
trap '/bin/rm -rf "$XDG_STATE_HOME"' EXIT
. "$ROOT/scripts/dreamskin.sh" --self-test-source 2>/dev/null || true

# resolve_command table
[ "$(resolve_command start)" = "start" ]
[ "$(resolve_command 1)" = "start" ]
[ "$(resolve_command bg)" = "bg" ]
[ "$(resolve_command theme)" = "theme" ]
[ "$(resolve_command import)" = "import" ]
[ "$(resolve_command restore)" = "restore" ]
[ "$(resolve_command autostart)" = "autostart" ]
[ "$(resolve_command nonsense)" = "" ]

# menu line rendering (no exec when --self-test-source)
[ "$(render_menu_item 1 start '启动 Codex 并应用换肤')" = "1" ]

# piped-stdin menu exit paths: 0, bare Enter, and invalid-then-0 all exit 0
printf '0\n' | /bin/bash "$ROOT/scripts/dreamskin.sh" >/dev/null 2>&1
printf '\n' | /bin/bash "$ROOT/scripts/dreamskin.sh" >/dev/null 2>&1
menu_out="$(printf 'zzz\n0\n' | /bin/bash "$ROOT/scripts/dreamskin.sh" 2>&1)"
[ "$(printf '%s\n' "$menu_out" | LC_ALL=C /usr/bin/grep -c '无效选择')" -eq 1 ]

# unknown subcommand exits 2
unknown_rc=0
"$ROOT/scripts/dreamskin.sh" nonsense >/dev/null 2>&1 && unknown_rc=0 || unknown_rc=$?
[ "$unknown_rc" -eq 2 ]

# interface regression guards: import must pass --file, doctor must forward
# its arguments to the status script
/usr/bin/grep -q 'import-theme-zip-linux.sh" --file "$zipfile"' "$ROOT/scripts/dreamskin.sh"
/usr/bin/grep -Fq 'exec "$SCRIPT_DIR/status-dream-skin-linux.sh" "$@" ;;' "$ROOT/scripts/dreamskin.sh"
# one-click dreamskin:// links must route to the community pipeline with the
# URL intact (resolve_command has no such case and dispatch would drop $1).
/usr/bin/grep -F -q 'dreamskin://*) dispatch community "$@"' "$ROOT/scripts/dreamskin.sh"

# Symlink invocation regression: /usr/bin/dreamskin and ~/.local/bin/dreamskin
# are symlinks into the engine tree; BASH_SOURCE is the link path, so
# SCRIPT_DIR must resolve the script's own symlinks to find common-linux.sh.
link_root="$(/bin/mktemp -d /tmp/dreamskin-symlink.XXXXXX)"
trap '/bin/rm -rf "$link_root" "$XDG_STATE_HOME"' EXIT
/bin/ln -s "$ROOT/scripts/dreamskin.sh" "$link_root/dreamskin"
printf '0\n' | /bin/bash "$link_root/dreamskin" >/dev/null 2>&1
# Autostart entry Exec values follow Desktop Entry quoting (not shell
# quoting): the engine path must go through desktop_exec_arg so spaces,
# quotes, backticks, dollar signs, or percent signs cannot corrupt the
# entry. HOME is pointed at a temp tree so the write stays hermetic.
/usr/bin/grep -q 'desktop_exec_arg' "$ROOT/scripts/dreamskin.sh" \
  || { printf 'autostart entry must encode Exec via desktop_exec_arg\n' >&2; exit 1; }
auto_root="$(/bin/mktemp -d /tmp/dreamskin-autostart.XXXXXX)"
trap '/bin/rm -rf "$link_root" "$auto_root" "$XDG_STATE_HOME"' EXIT
auto_home="$auto_root/autostart home"
printf 'a\n0\n' | HOME="$auto_home" /bin/bash "$ROOT/scripts/dreamskin.sh" >/dev/null 2>&1
auto_file="$auto_home/.config/autostart/codex-dream-skin.desktop"
[ -f "$auto_file" ] || { printf 'autostart entry was not created\n' >&2; exit 1; }
auto_exec="$(/usr/bin/grep -F 'Exec=' "$auto_file" | /usr/bin/head -n 1)"
[ "$auto_exec" = "Exec=/bin/bash \"$ROOT/scripts/dreamskin.sh\" start" ] \
  || { printf 'autostart Exec is not correctly quoted: %s\n' "$auto_exec" >&2; exit 1; }
# Toggling autostart off removes the entry.
printf 'a\n0\n' | HOME="$auto_home" /bin/bash "$ROOT/scripts/dreamskin.sh" >/dev/null 2>&1
[ ! -f "$auto_file" ] || { printf 'autostart entry was not removed\n' >&2; exit 1; }

# dispatch must forward subcommand arguments: `dreamskin status --deep`,
# `dreamskin pause --port N`, and `dreamskin update --json` used to drop
# everything after the subcommand (a --deep diagnosis then reported
# cdp=false because the flag never reached the status script). Exercise the
# real dreamskin.sh against a fixture engine whose status/pause/update
# targets just record their argv.
dispatch_root="$(/bin/mktemp -d /tmp/dreamskin-dispatch-args.XXXXXX)"
trap '/bin/rm -rf "$link_root" "$auto_root" "$dispatch_root" "$XDG_STATE_HOME"' EXIT
DISPATCH_ENGINE="$dispatch_root/engine"
DISPATCH_HOME="$dispatch_root/home"
DISPATCH_LOG="$dispatch_root/argv.log"
/usr/bin/mkdir -p "$DISPATCH_ENGINE/scripts" "$DISPATCH_HOME"
/bin/cp "$ROOT/scripts/dreamskin.sh" "$DISPATCH_ENGINE/scripts/"
/bin/cp "$ROOT/scripts/localization-linux.sh" "$DISPATCH_ENGINE/scripts/"
/usr/bin/printf '%s\n' '#!/bin/bash' \
  'fail() { printf "fixture failure: %s\n" "$*" >&2; exit 1; }' \
  'SKIN_VERSION="0.0.0"' \
  > "$DISPATCH_ENGINE/scripts/common-linux.sh"
/usr/bin/printf '%s\n' '#!/bin/bash' \
  'desktop_exec_arg() { printf "\"%s\"\n" "$1"; }' \
  > "$DISPATCH_ENGINE/scripts/desktop-entry-linux.sh"
for stub in status-dream-skin-linux.sh pause-dream-skin-linux.sh check-update-linux.sh; do
  /usr/bin/printf '%s\n' '#!/bin/bash' \
    '/usr/bin/printf "%s\n" "$*" >> "$DISPATCH_LOG"' \
    'exit 0' \
    > "$DISPATCH_ENGINE/scripts/$stub"
  /bin/chmod 755 "$DISPATCH_ENGINE/scripts/$stub"
done
/bin/chmod 755 "$DISPATCH_ENGINE/scripts/dreamskin.sh"

HOME="$DISPATCH_HOME" DISPATCH_LOG="$DISPATCH_LOG" \
  /bin/bash "$DISPATCH_ENGINE/scripts/dreamskin.sh" status --deep >/dev/null 2>&1
HOME="$DISPATCH_HOME" DISPATCH_LOG="$DISPATCH_LOG" \
  /bin/bash "$DISPATCH_ENGINE/scripts/dreamskin.sh" pause --port 9444 >/dev/null 2>&1
HOME="$DISPATCH_HOME" DISPATCH_LOG="$DISPATCH_LOG" \
  /bin/bash "$DISPATCH_ENGINE/scripts/dreamskin.sh" update --json >/dev/null 2>&1
/usr/bin/grep -Fxq -- '--deep' "$DISPATCH_LOG" \
  || { printf 'dreamskin status --deep lost its argument\n' >&2; exit 1; }
/usr/bin/grep -Fxq -- '--port 9444' "$DISPATCH_LOG" \
  || { printf 'dreamskin pause --port lost its argument\n' >&2; exit 1; }
/usr/bin/grep -Fxq -- '--json' "$DISPATCH_LOG" \
  || { printf 'dreamskin update --json lost its argument\n' >&2; exit 1; }

printf 'dreamskin dispatch tests passed\n'
