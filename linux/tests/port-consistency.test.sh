#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"

# The skin's default loopback CDP port is defined exactly once as
# SKIN_DEFAULT_PORT=9335 in common-linux.sh; the lightweight status probe
# keeps a synced local copy because it must not source the shared helpers.
# No other default-port literal (9335/9341) may appear in engine code lines:
# a divergent fallback (historically switch-theme's 9341) makes the hot path
# miss the live CDP endpoint and cold-restart the app on a different port.

VIOLATIONS=""
while IFS= read -r match; do
  [ -n "$match" ] || continue
  file="${match%%:*}"
  rest="${match#*:}"
  lineno="${rest%%:*}"
  text="${rest#*:}"
  trimmed="$(/usr/bin/printf '%s' "$text" | /usr/bin/sed 's/^[[:space:]]*//')"
  case "$trimmed" in
    '#'*) continue ;;
    SKIN_DEFAULT_PORT=9335|'SKIN_DEFAULT_PORT="9335"') continue ;;
    *9335*|*9341*)
      VIOLATIONS="$VIOLATIONS$file:$lineno: $text"$'\n'
      ;;
  esac
done <<MATCHES
$(/usr/bin/find "$ROOT/scripts" -name '*.sh' -exec /usr/bin/grep -Hn '9335\|9341' {} +)
MATCHES

if [ -n "$VIOLATIONS" ]; then
  printf 'stray default-port literals (use SKIN_DEFAULT_PORT):\n%s\n' "$VIOLATIONS" >&2
  exit 1
fi

# Every definition of the constant carries the canonical value (the status
# probe keeps its own local copy, quoted; normalize before comparing).
DEFINITIONS="$(/usr/bin/grep -Rh '^SKIN_DEFAULT_PORT=' "$ROOT/scripts" \
  | /usr/bin/tr -d '"' | /usr/bin/sort -u)"
[ "$DEFINITIONS" = 'SKIN_DEFAULT_PORT=9335' ] \
  || { printf 'unexpected SKIN_DEFAULT_PORT definitions: %s\n' "$DEFINITIONS" >&2; exit 1; }

# Every script that needs a default port references the shared constant
# (status keeps its own synced copy, checked above).
for engine_script in \
  start-dream-skin-linux.sh switch-theme-linux.sh pause-dream-skin-linux.sh \
  restore-dream-skin-linux.sh verify-dream-skin-linux.sh \
  install-dream-skin-linux.sh load-image-theme-linux.sh; do
  /usr/bin/grep -Fq 'PORT="$SKIN_DEFAULT_PORT"' "$ROOT/scripts/$engine_script" \
    || { printf '%s does not default its port to SKIN_DEFAULT_PORT\n' "$engine_script" >&2; exit 1; }
done

printf 'port consistency tests passed\n'
