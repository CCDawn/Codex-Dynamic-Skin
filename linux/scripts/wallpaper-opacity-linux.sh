#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
. "$SCRIPT_DIR/common-linux.sh"
. "$SCRIPT_DIR/theme-switch-lock-linux.sh"
ensure_node_runtime

usage() {
  printf '用法：dreamskin wallpaper status | set <0-100> | reset\n' >&2
  exit 2
}

if [ "$#" -eq 0 ]; then
  set -- status
fi
command="$1"
case "$command" in
  status)
    [ "$#" -eq 1 ] || usage
    ;;
  set)
    [ "$#" -eq 2 ] && [ -n "$2" ] || usage
    acquire_theme_switch_lock "$(new_operation_token)"
    trap 'release_theme_switch_lock' EXIT
    ;;
  reset)
    [ "$#" -eq 1 ] || usage
    acquire_theme_switch_lock "$(new_operation_token)"
    trap 'release_theme_switch_lock' EXIT
    ;;
  *)
    usage
    ;;
esac

"$NODE" "$SCRIPT_DIR/wallpaper-opacity.mjs" --state-root "$STATE_ROOT" "$@"
