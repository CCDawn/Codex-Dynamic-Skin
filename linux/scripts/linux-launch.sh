#!/bin/bash

# Linux-only helpers: locate and verify the official Codex desktop app,
# assemble Electron renderer flags, and launch it with CDP enabled.
# Sourced by common-linux.sh; do not execute directly.

# Testable pure helpers (kept free of side effects so tests can source this file).
session_type_of() {
  local xdg="${1:-}"
  local wayland_display="${2:-}"
  case "$xdg" in
    wayland) printf 'wayland' ;;
    x11) printf 'x11' ;;
    *)
      # Only trust the fallback display when it looks like a Wayland socket
      # (e.g. wayland-0); anything else means an X11 session.
      case "$wayland_display" in
        wayland*) printf 'wayland' ;;
        *) printf 'x11' ;;
      esac
      ;;
  esac
}

is_nvidia_present() {
  local root="${1:-/}"
  if [ -d "$root/sys/module/nvidia" ] && [ -d "$root/sys/module/nvidia_drm" ]; then
    printf 'true'
  else
    printf 'false'
  fi
}

assemble_renderer_flags() {
  local session="${1:-x11}"
  local nvidia="${2:-false}"
  local override="${3:-}"
  if [ -n "$override" ]; then
    case "$override" in
      wayland|x11) ;;
      *) fail "Unknown renderer override: $override" ;;
    esac
    session="$override"
  fi
  case "$session" in
    x11) printf -- '--ozone-platform=x11\n' ;;
    wayland)
      if [ "$nvidia" = "true" ]; then
        printf -- '--ozone-platform=x11\n'
      else
        printf -- '--ozone-platform=wayland\n'
        printf -- '--enable-wayland-ime\n'
      fi
      ;;
    *) fail "Unknown session type: $session" ;;
  esac
}

appimage_approval_path() {
  local sha="$1"
  local appimage_path="$2"
  local canonical=""
  canonical="$(cd "$(dirname "$appimage_path")" 2>/dev/null && pwd -P)/$(basename "$appimage_path")" \
    || canonical="$appimage_path"
  local suffix=""
  suffix="$(/usr/bin/printf '%s\n%s' "$canonical" "$sha" | /usr/bin/sha256sum | /usr/bin/cut -c1-24)"
  /usr/bin/printf '%s/appimage-approval-%s.json' "${STATE_ROOT:-/tmp}" "$suffix"
}

# Pure helper: does apt-cache policy output come from an official OpenAI repo?
# OpenAI serves the Linux app from either https://platform.openai.com/codex/
# or an https://*.oaistatic.com/codex-app-prod/ host (verified on real
# installs: persistent.oaistatic.com). The origin is anchored to scheme+host
# so a hostile repo URL cannot smuggle the pattern into its path.
codex_origin_is_official() {
  local policy_output="${1:-}"
  /usr/bin/printf '%s' "$policy_output" \
    | /usr/bin/grep -Eq '(^|[[:space:]])https://platform\.openai\.com/codex/|(^|[[:space:]])https://([a-z0-9.-]+\.)?oaistatic\.com/codex-app-prod/'
}

# Pure helper: is the official repository present in the apt source
# definitions themselves? Real installs that have not run `apt update` yet
# show only /var/lib/dpkg/status in apt-cache policy output, so the policy
# check alone would fail-closed on a legitimate machine. Accepts both
# formats apt supports: one-line .list entries (the URI is a
# whitespace-delimited token, same anchoring as the policy regex) and
# deb822 .sources stanzas (anchored on the URIs: key, so a description or
# comment cannot smuggle the pattern). The first argument defaults to
# /etc/apt; tests pass a fixture directory instead.
codex_apt_sources_are_official() {
  local apt_dir="${1:-/etc/apt}"
  local file="" line="" uri_lines=""
  local candidates=()
  if [ -f "$apt_dir/sources.list" ]; then candidates+=("$apt_dir/sources.list"); fi
  for file in "$apt_dir"/sources.list.d/*.list; do
    if [ -f "$file" ]; then candidates+=("$file"); fi
  done
  for file in "${candidates[@]}"; do
    while IFS= read -r line; do
      case "$line" in *'#'*) line="${line%%#*}" ;; esac
      if codex_origin_is_official "$line"; then return 0; fi
    done < "$file"
  done
  for file in "$apt_dir"/sources.list.d/*.sources; do
    if [ -f "$file" ]; then
      uri_lines="$(LC_ALL=C /usr/bin/sed -n 's/^[[:space:]]*URIs:[[:space:]]*//p' "$file")" || true
      if [ -n "$uri_lines" ] && codex_origin_is_official "$uri_lines"; then return 0; fi
    fi
  done
  return 1
}

installed_codex_origin_is_official() {
  local policy_output="${1:-}" installed_version="${2:-}"
  [ -n "$installed_version" ] || return 1
  local version_policy=""
  version_policy="$(printf '%s\n' "$policy_output" | /usr/bin/awk -v wanted="$installed_version" '
    $1 == "***" { active = (($2 "") == wanted); next }
    NF == 2 && $2 ~ /^[0-9]+$/ { active = (($1 "") == wanted); next }
    active { print }
  ')"
  codex_origin_is_official "$version_policy"
}

# Pure helper: admit an installed Codex version that the official repository
# no longer serves. The official apt repository only keeps the latest
# release: once OpenAI publishes a newer version, an official install that
# has not upgraded yet loses its repository entry and apt-cache policy shows
# the installed version only under /var/lib/dpkg/status — the checks above
# would fail-closed a legitimate official install. Admit exactly that shape:
# the installed version has a policy section with no repository entry at all
# (in particular none from a third-party mirror), the policy still lists at
# least one official-served version, and the installed version is not newer
# than every official-served one (dpkg version ordering, so 26.9 < 26.10).
# Anything else — a third-party entry for the installed version, an
# installed version newer than all official ones, no official version, or a
# missing installed section — stays rejected.
installed_codex_is_stale_official() {
  local policy_output="${1:-}" installed_version="${2:-}"
  [ -n "$installed_version" ] || return 1
  local installed_section=""
  # Same section extraction as installed_codex_origin_is_official: the lines
  # that belong to the installed version's entry in the version table. The
  # "" concatenation forces STRING comparison: pure-numeric-looking versions
  # (1.1 vs 1.10) compare equal as awk strnums yet are distinct dpkg
  # versions, and a numerically merged section would smear another version's
  # repository lines into the installed one.
  installed_section="$(printf '%s\n' "$policy_output" | /usr/bin/awk -v wanted="$installed_version" '
    $1 == "***" { active = (($2 "") == wanted); next }
    NF == 2 && $2 ~ /^[0-9]+$/ { active = (($1 "") == wanted); next }
    active { print }
  ')"
  [ -n "$installed_section" ] || return 1
  # Any repository serving the exact installed version (official or not)
  # keeps the version-level verdict authoritative: official service is
  # already handled by installed_codex_origin_is_official, third-party
  # service must stay fail-closed.
  if /usr/bin/printf '%s\n' "$installed_section" | /usr/bin/grep -Eq '(^|[[:space:]])https?://'; then
    return 1
  fi
  # Emit "<version>\t<line>" for every repository line of every version and
  # filter through codex_origin_is_official, so the official-origin verdict
  # reuses the single URL pattern instead of a second copy of it.
  local official_version="" official_line=""
  while IFS=$'\t' read -r official_version official_line; do
    [ -n "$official_version" ] || continue
    codex_origin_is_official "$official_line" || continue
    # One official-served version at or above the installed one admits the
    # install.
    if /usr/bin/dpkg --compare-versions "$installed_version" le "$official_version"; then
      return 0
    fi
  done < <(printf '%s\n' "$policy_output" | /usr/bin/awk '
    $1 == "***" { version = $2; next }
    NF == 2 && $2 ~ /^[0-9]+$/ { version = $1; next }
    $0 ~ /https?:\/\// { print version "\t" $0 }
  ')
  return 1
}

# Pure helper: does the apt-cache policy output carry any repository entry at
# all? Install machines that never fetched package lists show only the local
# /var/lib/dpkg/status source — the single case where the configured apt
# source definitions are admissible origin evidence. Once any repository line
# exists, the version-level policy verdict is authoritative and must stand,
# so a same-named package from anywhere cannot ride in on a configured
# official source.
policy_has_only_dpkg_status() {
  local policy_output="${1:-}"
  /usr/bin/printf '%s\n' "$policy_output" | /usr/bin/grep -q '/var/lib/dpkg/status' || return 1
  ! /usr/bin/printf '%s\n' "$policy_output" | /usr/bin/grep -Eq '(^|[[:space:]])https?://'
}

# Pure helper: filter dpkg -V output down to regular-file violations. Only
# missing or content-modified regular files fail the install; conffile lines
# carry a standalone "c" flag column and local admin edits to those are
# expected. Empty input (fully clean verify) yields no output.
dpkg_verify_regular_file_violations() {
  LC_ALL=C /usr/bin/printf '%s\n' "${1:-}" | /usr/bin/awk 'NF && $2 != "c"'
}

listeners_are_loopback() {
  printf '%s\n' "${1:-}" | /usr/bin/awk '
    NF { count++; if ($4 !~ /^127\.0\.0\.1:[0-9]+$/ && $4 !~ /^\[::1\]:[0-9]+$/ && $4 !~ /^::1:[0-9]+$/) bad = 1 }
    END { exit (!count || bad) }
  '
}

cdp_listener_is_loopback() {
  local listeners=""
  listeners="$(/usr/bin/ss -ltnH "sport = :$1" 2>/dev/null)" || return 1
  listeners_are_loopback "$listeners"
}

require_linux_runtime() {
  local verification_mode="${1:-deep}"
  case "$verification_mode" in deep|quick) ;; *) fail "Unknown runtime verification mode: $verification_mode" ;; esac
  discover_codex_app
  ensure_node_runtime
  verify_codex_install
}

# Returns 0 when the candidate is the real Electron binary (an ELF
# executable), not a launcher shell script or a directory. Deb layouts ship
# both (e.g. /usr/lib/chatgpt/codex-launcher is a sh wrapper exec'ing
# /usr/lib/chatgpt/ChatGPT); process identity compares /proc/pid/exe, which
# always points at the ELF, so discovery must prefer it.
codex_candidate_is_binary() {
  local candidate="$1"
  [ -f "$candidate" ] && [ -x "$candidate" ] || return 1
  LC_ALL=C /usr/bin/file -b "$candidate" 2>/dev/null | /usr/bin/grep -q 'ELF.*executable'
}

discover_codex_app() {
  local candidate=""
  local configured="${CODEX_APP_IMAGE:-}"
  local fallback_set="false"
  local pkg=""
  local pkg_status=""

  CODEX_EXE=""
  CODEX_VERSION=""
  CODEX_LAUNCH_KIND=""

  # 1. dpkg-installed package (preferred: officially signed repository)
  for pkg in codex-desktop chatgpt-desktop chatgpt; do
    pkg_status="$(/usr/bin/dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null || true)"
    case "$pkg_status" in
      "install ok installed")
        fallback_set="false"
        while IFS= read -r candidate; do
          [ -n "$candidate" ] || continue
          if codex_candidate_is_binary "$candidate"; then
            # Resolve the launcher symlink (e.g. /usr/bin/codex-desktop) to
            # the real binary so /proc/pid/exe canonical comparisons match.
            CODEX_EXE="$(readlink -f "$candidate")"
            CODEX_VERSION="$(/usr/bin/dpkg-query -W -f='${Version}' "$pkg" 2>/dev/null || true)"
            CODEX_PACKAGE="$pkg"
            CODEX_LAUNCH_KIND="deb"
            break
          fi
          # Keep the first executable non-binary match as a last-resort
          # fallback for layouts without a separate ELF binary. Never the
          # package's chatgpt directory itself.
          if [ "$fallback_set" = "false" ] && [ -x "$candidate" ] && [ ! -d "$candidate" ]; then
            CODEX_EXE="$(readlink -f "$candidate")"
            CODEX_VERSION="$(/usr/bin/dpkg-query -W -f='${Version}' "$pkg" 2>/dev/null || true)"
            CODEX_PACKAGE="$pkg"
            CODEX_LAUNCH_KIND="deb"
            fallback_set="true"
          fi
        done < <(/usr/bin/dpkg-query -L "$pkg" 2>/dev/null \
          | /usr/bin/grep -E -i '(codex|chatgpt)[^/]*$' | /usr/bin/grep -v -E '\.(so|1)$' || true)
        [ -n "${CODEX_EXE:-}" ] && break
        ;;
    esac
  done

  # 2. PATH binary (AppImage / manually added)
  if [ -z "${CODEX_EXE:-}" ]; then
    candidate="$(command -v codex-desktop 2>/dev/null || command -v chatgpt-desktop 2>/dev/null || true)"
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      CODEX_EXE="$(readlink -f "$candidate")"
      CODEX_VERSION="unknown"
      CODEX_LAUNCH_KIND="binary"
    fi
  fi

  # 3. AppImage search (configured path wins, then ~/Applications)
  if [ -z "${CODEX_EXE:-}" ]; then
    for candidate in "$configured" "$HOME/Applications"/Codex*.AppImage "$HOME/Applications"/ChatGPT*.AppImage; do
      [ -n "$candidate" ] || continue
      [ -f "$candidate" ] || continue
      CODEX_EXE="$(cd "$(dirname "$candidate")" && pwd -P)/$(basename "$candidate")"
      CODEX_VERSION="unknown"
      CODEX_LAUNCH_KIND="appimage"
      break
    done
  fi

  [ -n "${CODEX_EXE:-}" ] || fail "Could not find the official Codex desktop app. Install it from OpenAI's apt repository (codex-desktop) or download the AppImage."
  [ -x "$CODEX_EXE" ] || fail "Codex executable is missing or not executable: $CODEX_EXE"
  export CODEX_EXE CODEX_VERSION CODEX_PACKAGE CODEX_LAUNCH_KIND
}

verify_codex_install() {
  case "${CODEX_LAUNCH_KIND:-}" in
    deb)
      local policy_output="" installed_version=""
      [ -x /usr/bin/apt-cache ] || fail "apt-cache is required to verify the installed Codex package."
      policy_output="$(LC_ALL=C /usr/bin/apt-cache policy "$CODEX_PACKAGE" 2>/dev/null)" || fail "Could not read Codex package origin metadata."
      installed_version="$(/usr/bin/dpkg-query -W -f='${Version}' "$CODEX_PACKAGE" 2>/dev/null)" || fail "Could not read the installed Codex version."
      # Admission evidence, checked in order. Primary: the installed version
      # is served by the official repository per apt-cache policy. Second:
      # the official repository is configured in the apt source definitions
      # — admissible only when the policy output has no repository entries
      # at all (installs that have not fetched package lists yet show only
      # /var/lib/dpkg/status). Third: the official repository only keeps the
      # latest release, so an official install that has not upgraded yet
      # shows its version only under /var/lib/dpkg/status once a newer
      # release exists; admit it (with an upgrade hint) when no repository
      # serves that exact version, an official version is still listed, and
      # the installed version is not newer than the official one. With any
      # repository line present the version-level verdict is authoritative,
      # so a same-named package from another origin stays fail-closed.
      if installed_codex_origin_is_official "$policy_output" "$installed_version"; then
        :
      elif { policy_has_only_dpkg_status "$policy_output" && codex_apt_sources_are_official; }; then
        :
      elif installed_codex_is_stale_official "$policy_output" "$installed_version"; then
        printf 'ChatGPT Dream Skin: the installed Codex version %s is older than the latest release in the official OpenAI repository; update with: sudo apt update && sudo apt install --only-upgrade %s\n' "$installed_version" "$CODEX_PACKAGE" >&2
      else
        fail "The installed Codex version is not available from the official OpenAI repository. Restore or reinstall the official app before continuing."
      fi
      local integrity_output="" integrity_rc=0
      # dpkg -V exits 0 (clean) or 1 (differences found); anything else means
      # the verify itself failed and must fail closed.
      integrity_output="$(/usr/bin/dpkg -V "$CODEX_PACKAGE" 2>/dev/null)" || integrity_rc=$?
      case "$integrity_rc" in
        0|1) ;;
        *) fail "Could not verify Codex package integrity." ;;
      esac
      if [ -n "$(dpkg_verify_regular_file_violations "$integrity_output")" ]; then
        fail "The installed Codex package files fail the dpkg integrity check (modified or missing regular files). Reinstall the official app before continuing."
      fi
      ;;
    appimage|binary)
      verify_appimage_approval || fail "AppImage/binary Codex installs cannot be verified. Run this tool with --allow-unsigned once after confirming the file is the official OpenAI download."
      ;;
    *)
      fail "Unknown Codex launch kind: ${CODEX_LAUNCH_KIND:-missing}"
      ;;
  esac
}

verify_appimage_approval() {
  [ -n "${CODEX_EXE:-}" ] || return 1
  local sha=""
  sha="$("$NODE" -e 'const c=require("node:crypto");const fs=require("node:fs");process.stdout.write(c.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex"));' "$CODEX_EXE" 2>/dev/null || true)"
  [ -n "$sha" ] || return 1
  local approval_file=""
  approval_file="$(appimage_approval_path "$sha" "$CODEX_EXE")"
  [ -f "$approval_file" ]
}

record_appimage_approval() {
  ensure_state_root
  local sha=""
  sha="$("$NODE" -e 'const c=require("node:crypto");const fs=require("node:fs");process.stdout.write(c.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex"));' "$CODEX_EXE" 2>/dev/null || true)"
  [ -n "$sha" ] || fail "Could not hash $CODEX_EXE"
  local approval_file=""
  approval_file="$(appimage_approval_path "$sha" "$CODEX_EXE")"
  "$NODE" -e '
    const fs = require("node:fs");
    const [file, exe, sha] = process.argv.slice(1);
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify({ exe, sha256: sha, approvedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, file);
  ' "$approval_file" "$CODEX_EXE" "$sha"
  printf 'Recorded one-time approval for unsigned Codex install: %s\n' "$CODEX_EXE" >&2
}

listener_pids() {
  local port="$1"
  local pids=""
  local lsof_bin=""
  if command -v ss >/dev/null 2>&1; then
    pids="$(/usr/bin/ss -ltnHp "sport = :$port" 2>/dev/null \
      | /usr/bin/sed -n 's/.*pid=\([0-9]\+\).*/\1/p' | /usr/bin/sort -u || true)"
  fi
  # Debian/Ubuntu ship lsof at /usr/bin (not /usr/sbin); resolve it instead
  # of hardcoding a path and only run it when the resolver found a binary.
  lsof_bin="$(command -v lsof 2>/dev/null || true)"
  if [ -z "$pids" ] && [ -n "$lsof_bin" ]; then
    pids="$( "$lsof_bin" -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | /usr/bin/sort -u || true)"
  fi
  printf '%s\n' "$pids"
}

process_executable_path() {
  readlink -f "/proc/$1/exe" 2>/dev/null || true
}

electron_flags_lines() {
  local session=""
  local nvidia="false"
  local override="${CODEX_RENDERER:-}"
  session="$(session_type_of "${XDG_SESSION_TYPE:-}" "${WAYLAND_DISPLAY:-}")"
  nvidia="$(is_nvidia_present)"
  if [ -f "$ELECTRON_FLAGS_PATH" ]; then
    if /usr/bin/grep -v -E '^\s*#|^\s*$' "$ELECTRON_FLAGS_PATH" | /usr/bin/grep -q -- '--remote-debugging'; then
      fail "Custom Electron flags must not override the managed remote-debugging endpoint."
      return 1
    fi
    /usr/bin/grep -v -E '^\s*#|^\s*$' "$ELECTRON_FLAGS_PATH" || true
    printf '\n'
  fi
  assemble_renderer_flags "$session" "$nvidia" "$override"
}

# Is there a display server this launch can attach to? DISPLAY /
# XAUTHORITY / WAYLAND_DISPLAY are taken from the caller's environment
# unchanged. When they are missing (SSH without forwarding, a systemd user
# unit outside a graphical session), fail fast with one clear error instead
# of a 45-second CDP timeout followed by a generic log pointer.
require_display_for_launch() {
  local session="${1:-x11}"
  case "$session" in
    wayland)
      if [ -n "${WAYLAND_DISPLAY:-}" ] || [ -n "${DISPLAY:-}" ]; then return 0; fi
      fail "No display session is available (WAYLAND_DISPLAY and DISPLAY are both unset). Launch the app from a desktop session, or set WAYLAND_DISPLAY (or DISPLAY) and its authentication file for non-interactive runs."
      ;;
    *)
      if [ -n "${DISPLAY:-}" ]; then return 0; fi
      fail "No X11 display is available (DISPLAY is unset). Launch the app from a desktop session, or set DISPLAY and XAUTHORITY for non-interactive runs."
      ;;
  esac
}

# Best-effort window raise before renderer visibility verification. The
# injector only calls Page.bringToFront when CODEX_DREAM_SKIN_BRING_TO_FRONT=1
# (fork parity with macOS/Windows), so a minimized or fully occluded window
# would fail the visibility verification closed. Raise the window with
# wmctrl or xdotool when either is already installed: never a hard
# dependency, never a launch failure. Returns 0 when a raise was attempted
# and 1 when no raise tool exists (callers may tailor their hints to that).
#
# Match by window CLASS, not by title: titles containing "ChatGPT" appear on
# unrelated windows (browsers, dashboards), and raising those would steal
# other people's windows. Verified on the official chatgpt deb (xprop):
# WM_CLASS res_class is "Chatgpt" (lowercase c, uppercase G), res_name is
# "chatgpt" (or "chatgpt (<user-data-dir>)" with a custom profile).
activate_codex_window() {
  if command -v wmctrl >/dev/null 2>&1; then
    # -x matches the WM_CLASS, joined as res_name.res_class, as a
    # case-INSENSITIVE substring (wmctrl 1.07: g_utf8_casefold + strstr);
    # classes only, never window titles.
    wmctrl -x -a "Chatgpt" >/dev/null 2>&1 || true
    return 0
  fi
  if command -v xdotool >/dev/null 2>&1; then
    # --class matches case-sensitively; both casings are tried for install
    # variants. No --title fallback: a title match could raise an unrelated
    # window whose title merely contains "ChatGPT".
    xdotool search --onlyvisible --class "Chatgpt" windowactivate >/dev/null 2>&1 \
      || xdotool search --onlyvisible --class "chatgpt" windowactivate >/dev/null 2>&1 \
      || true
    return 0
  fi
  return 1
}

# Shared launch arguments for every path that starts the app. The official
# desktop app ignores userData changes after startup, so a custom profile
# directory must arrive on the command line (optional; unset keeps the
# default per-user profile). Both launch paths (CDP and plain restart) use
# this, so restore/restart can never fall back to the default profile and
# silently create one in the user's home.
APP_EXTRA_ARGS=()
assemble_app_launch_arguments() {
  APP_EXTRA_ARGS=()
  local user_data_dir="${CODEX_DREAM_SKIN_USER_DATA_DIR:-}"
  case "$user_data_dir" in
    *$'\n'*) fail "CODEX_DREAM_SKIN_USER_DATA_DIR must not contain newlines." ;;
  esac
  if [ -n "$user_data_dir" ]; then
    APP_EXTRA_ARGS=(--user-data-dir="$user_data_dir")
  fi
}

launch_codex_with_cdp() {
  local port="$1"
  local flags=""
  assemble_app_launch_arguments
  require_display_for_launch "$(session_type_of "${XDG_SESSION_TYPE:-}" "${WAYLAND_DISPLAY:-}")"
  : > "$APP_LOG"
  : > "$APP_ERROR_LOG"
  flags="$(electron_flags_lines)" || return 1
  # Disable pathname expansion for the flag list (word splitting only), so a
  # user flag can never be interpreted as a glob pattern.
  ( set -f
    /usr/bin/nohup "$CODEX_EXE" \
      $flags \
      ${APP_EXTRA_ARGS[@]+"${APP_EXTRA_ARGS[@]}"} \
      --remote-debugging-address=127.0.0.1 \
      --remote-debugging-port="$port" \
      >>"$APP_LOG" 2>>"$APP_ERROR_LOG" &
  )
}

launch_codex_normally() {
  assemble_app_launch_arguments
  require_display_for_launch "$(session_type_of "${XDG_SESSION_TYPE:-}" "${WAYLAND_DISPLAY:-}")"
  /usr/bin/nohup "$CODEX_EXE" \
    ${APP_EXTRA_ARGS[@]+"${APP_EXTRA_ARGS[@]}"} \
    >>"$APP_LOG" 2>>"$APP_ERROR_LOG" &
}

release_codex_launchd_job() {
  return 0
}
