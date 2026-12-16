#!/bin/bash

# A browser protocol permission is not approval to change the active theme.
# Require a separate local confirmation; headless invocations fail closed.
# Sourcing localization here keeps this helper self-contained: it may be
# sourced directly (tests) or through community-apply-linux.sh (common-linux
# already pulled it in); double sourcing is harmless. The directory comes
# from parameter expansion instead of dirname so the helper works even under
# a stripped PATH (tests stub every command away).
_CONFIRM_DIR="${BASH_SOURCE[0]%/*}"
. "$_CONFIRM_DIR/localization-linux.sh"

confirm_community_theme() {
  local name="$1"
  local version="$2"
  local answer=""
  local zenity_rc=0
  if [ -t 0 ]; then
    printf 'Apply Dream Skin theme "%s" (v%s)? [y/N] ' "$name" "$version" >&2
    read -r answer || return 1
    case "$answer" in y|Y|yes|YES) return 0 ;; *) return 1 ;; esac
  fi
  if command -v zenity >/dev/null 2>&1; then
    zenity --question --default-cancel --no-markup --title="Dream Skin" \
      --text="Apply theme \"$name\" (v$version) to Codex?" \
      --ok-label="$(dreamskin_text apply)" --cancel-label="$(dreamskin_text cancel)"
    zenity_rc=$?
    # 0/1 are explicit confirm/cancel answers. Anything else means the dialog
    # could not be shown at all (e.g. SSH without a display): fail closed
    # with a clear reason instead of reporting a silent "cancel".
    [ "$zenity_rc" -le 1 ] && return "$zenity_rc"
    printf 'Dream Skin: %s\n' "$(dreamskin_text apply_unconfirmed)" >&2
    return 1
  fi
  # No terminal and no dialog tool: nothing was confirmed, so nothing is
  # applied. Reuse the localized "apply failed; result unconfirmed" copy.
  printf 'Dream Skin: %s\n' "$(dreamskin_text apply_unconfirmed)" >&2
  return 1
}
