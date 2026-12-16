#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"

# Fork branding: the bundled Linux presets belong to this fork. The upstream
# repository name must not appear anywhere under linux/presets, and the
# gothic preset must stay byte-identical to the macos preset (single source
# of truth for the shared preset copy).
if /usr/bin/grep -rq 'Fei-Away' "$ROOT/presets"; then
  printf 'upstream repository name found under linux/presets\n' >&2
  /usr/bin/grep -rn 'Fei-Away' "$ROOT/presets" >&2
  exit 1
fi

MACOS_GOTHIC="$ROOT/../macos/presets/preset-gothic-void-crusade/theme.json"
LINUX_GOTHIC="$ROOT/presets/preset-gothic-void-crusade/theme.json"
[ -f "$MACOS_GOTHIC" ] || { printf 'macos gothic preset missing: %s\n' "$MACOS_GOTHIC" >&2; exit 1; }
[ -f "$LINUX_GOTHIC" ] || { printf 'linux gothic preset missing: %s\n' "$LINUX_GOTHIC" >&2; exit 1; }
/usr/bin/cmp -s "$LINUX_GOTHIC" "$MACOS_GOTHIC" \
  || { printf 'linux gothic preset drifted from the macos preset\n' >&2; exit 1; }

printf 'presets branding tests passed\n'
