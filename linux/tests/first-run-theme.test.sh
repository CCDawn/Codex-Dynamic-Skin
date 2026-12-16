#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
NODE="${NODE:-$(command -v node)}"
[ -x "$NODE" ] || { printf 'node was not found. Install nodejs (>= 22) first.\n' >&2; exit 1; }
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-first-run.XXXXXX)"
trap '/bin/rm -rf "$TMP"' EXIT

# The lazy first-run seed guard lives in common-linux.sh so it can be
# sourced and called directly. STATE_ROOT is derived from XDG_STATE_HOME at
# source time, so pointing it at a temp tree keeps the guard, its seeding,
# and the switch-theme staging it invokes (--no-apply: stages only, never
# launches Codex) fully hermetic.
#
# Fork contract: first run stages the built-in default theme from
# assets/theme.json (appearance "none" — the skin never pins the app's own
# appearance). The upstream Linux port instead force-applied the community
# preset preset-gothic-void-crusade; that must stay gone. Bundled presets
# are still seeded into the library, but only ever activate through an
# explicit user selection.
ASSETS_THEME="$ROOT/assets/theme.json"
DEFAULT_ID="$(/usr/bin/sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$ASSETS_THEME" | /usr/bin/head -n 1)"
case "$DEFAULT_ID" in
  ''|.*|*[!A-Za-z0-9._-]*) printf 'assets theme id is not testable: %s\n' "$DEFAULT_ID" >&2; exit 1 ;;
esac

run_guard() {
  local output="$1"
  XDG_STATE_HOME="$TMP/state" NODE="$NODE" /bin/bash -c '
    set -euo pipefail
    . "$1/scripts/common-linux.sh"
    ensure_first_run_theme
  ' _ "$ROOT" >"$output" 2>&1
}

STATE_ROOT="$TMP/state/codex-dream-skin"

# First call on a fresh state tree: seeds bundled presets into the theme
# library and stages the built-in default theme as the active theme. The
# staged theme.json must be byte-identical to assets/theme.json.
run_guard "$TMP/guard-1.log"
[ -f "$STATE_ROOT/themes/preset-gothic-void-crusade/theme.json" ]
[ -f "$STATE_ROOT/themes/$DEFAULT_ID/theme.json" ]
[ -f "$STATE_ROOT/theme/theme.json" ]
/usr/bin/cmp -s "$ASSETS_THEME" "$STATE_ROOT/theme/theme.json" \
  || { printf 'staged first-run theme is not the built-in default\n' >&2; exit 1; }

# The built-in default owns its library id exclusively: when a bundled
# preset directory shares that id (the development tree's restricted
# wallpaper preset), the seeder must skip it so the library copy is the
# asset default — byte-identical theme.json, and no preset-only payload
# (the wallpaper) leaked in.
/usr/bin/cmp -s "$ASSETS_THEME" "$STATE_ROOT/themes/$DEFAULT_ID/theme.json" \
  || { printf 'library copy for the default id is not the built-in default\n' >&2; exit 1; }
[ ! -e "$STATE_ROOT/themes/$DEFAULT_ID/background.jpg" ] \
  || { printf 'restricted wallpaper preset leaked into the default id slot\n' >&2; exit 1; }

# Re-run is idempotent and must not disturb existing user themes: a user
# edit marker inside a seeded preset and a custom pack both survive, and the
# staged default stays exactly as published.
/usr/bin/mkdir -p "$STATE_ROOT/themes/custom-evening"
/usr/bin/printf '{}\n' > "$STATE_ROOT/themes/custom-evening/theme.json"
/usr/bin/printf 'user-edit\n' > "$STATE_ROOT/themes/preset-gothic-void-crusade/USER_EDIT"
/usr/bin/printf 'user-edit\n' > "$STATE_ROOT/themes/$DEFAULT_ID/USER_EDIT"
run_guard "$TMP/guard-2.log"
[ -d "$STATE_ROOT/themes/custom-evening" ]
[ -f "$STATE_ROOT/themes/custom-evening/theme.json" ]
[ -f "$STATE_ROOT/themes/preset-gothic-void-crusade/USER_EDIT" ]
[ -f "$STATE_ROOT/themes/$DEFAULT_ID/USER_EDIT" ]
/usr/bin/cmp -s "$ASSETS_THEME" "$STATE_ROOT/theme/theme.json" \
  || { printf 'idempotent re-run disturbed the staged theme\n' >&2; exit 1; }

# With every preset and the active stage removed (simulating a state tree
# that never got an install-time seed), the guard seeds and stages again.
# The built-in default pack stays in the library (it is not preset-*), so
# staging reuses the library copy without recopying assets.
/usr/bin/rm -rf "$STATE_ROOT/themes"/preset-* "$STATE_ROOT/theme"
run_guard "$TMP/guard-3.log"
[ -f "$STATE_ROOT/themes/preset-gothic-void-crusade/theme.json" ]
[ -f "$STATE_ROOT/theme/theme.json" ]
/usr/bin/cmp -s "$ASSETS_THEME" "$STATE_ROOT/theme/theme.json" \
  || { printf 're-seeded active theme is not the built-in default\n' >&2; exit 1; }

# A missing bundled asset fails closed with a clear message instead of
# staging a broken active theme. PROJECT_ROOT is overridden after sourcing
# (source time derives it from the script location).
XDG_STATE_HOME="$TMP/state2" NODE="$NODE" /bin/bash -c '
  set -euo pipefail
  . "$1/scripts/common-linux.sh"
  PROJECT_ROOT="$1/empty-root"
  ensure_first_run_theme
' _ "$ROOT" >"$TMP/guard-4.log" 2>&1 \
  && { printf 'missing assets/theme.json must fail closed\n' >&2; exit 1; }
/usr/bin/grep -q 'Built-in default theme is missing' "$TMP/guard-4.log"

printf 'first-run theme tests passed\n'
