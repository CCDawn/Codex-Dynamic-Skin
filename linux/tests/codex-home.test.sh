#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-codexhome.XXXXXX)"
# Sourcing common-linux.sh must never touch the real user state tree.
XDG_STATE_HOME="$TMP/state"
export XDG_STATE_HOME
/usr/bin/mkdir -p "$XDG_STATE_HOME"
trap '/bin/rm -rf "$TMP"' EXIT

# Both layers honor CODEX_HOME as the Codex data directory (config.toml
# lives there); unset means ~/.codex. The shell layer resolves CONFIG_PATH
# from the environment at source time.
CONFIG_FROM_ENV="$(CODEX_HOME=/opt/codex-home HOME="$TMP/home" /bin/bash -c '
  . "$1/scripts/common-linux.sh"
  printf "%s" "$CONFIG_PATH"
' _ "$ROOT")"
[ "$CONFIG_FROM_ENV" = "/opt/codex-home/config.toml" ] \
  || { printf 'CODEX_HOME must override the config path, got: %s\n' "$CONFIG_FROM_ENV" >&2; exit 1; }

CONFIG_DEFAULT="$(env -u CODEX_HOME HOME="$TMP/home" /bin/bash -c '
  . "$1/scripts/common-linux.sh"
  printf "%s" "$CONFIG_PATH"
' _ "$ROOT")"
[ "$CONFIG_DEFAULT" = "$TMP/home/.codex/config.toml" ] \
  || { printf 'default config path must stay under HOME/.codex, got: %s\n' "$CONFIG_DEFAULT" >&2; exit 1; }

printf 'codex home tests passed\n'
