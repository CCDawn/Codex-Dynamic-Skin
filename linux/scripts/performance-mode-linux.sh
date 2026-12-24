#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
. "$SCRIPT_DIR/common-linux.sh"
. "$SCRIPT_DIR/theme-switch-lock-linux.sh"
ensure_node_runtime

usage() {
  printf '用法：dreamskin performance status | smooth | balanced | saver | set <smooth|balanced|saver> | reset\n' >&2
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
  smooth|balanced|saver|reset)
    [ "$#" -eq 1 ] || usage
    acquire_theme_switch_lock "$(new_operation_token)"
    trap 'release_theme_switch_lock' EXIT
    ;;
  set)
    [ "$#" -eq 2 ] || usage
    case "$2" in smooth|balanced|saver) ;; *) usage ;; esac
    acquire_theme_switch_lock "$(new_operation_token)"
    trap 'release_theme_switch_lock' EXIT
    ;;
  *)
    usage
    ;;
esac

"$NODE" "$SCRIPT_DIR/performance-mode.mjs" "$@"
