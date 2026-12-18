#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
# Isolate the shared state tree: sourced helpers that fail write notes under
# XDG_STATE_HOME, never into the real ~/.local/state tree.
XDG_STATE_HOME="$(/usr/bin/mktemp -d /tmp/dreamskin-launch-state.XXXXXX)"
export XDG_STATE_HOME
. "$ROOT/scripts/linux-launch.sh"

# session_type detection
[ "$(session_type_of x11 wayland)" = "x11" ]
[ "$(session_type_of wayland x11)" = "wayland" ]
[ "$(session_type_of '' wayland)" = "wayland" ]
[ "$(session_type_of '' wayland-0)" = "wayland" ]
[ "$(session_type_of '' bogus)" = "x11" ]
[ "$(session_type_of bogus x11)" = "x11" ]

# nvidia detection is rooted at a caller-supplied base (testable anywhere)
NV_ROOT="$(mktemp -d /tmp/dreamskin-nv.XXXXXX)"
FLAGS_FILE="$(mktemp /tmp/dreamskin-flags.XXXXXX)"
trap 'rm -rf "$NV_ROOT" "$FLAGS_FILE"' EXIT
mkdir -p "$NV_ROOT/sys/module/nvidia" "$NV_ROOT/sys/module/nvidia_drm"
[ "$(is_nvidia_present "$NV_ROOT")" = "true" ]
[ "$(is_nvidia_present "$NV_ROOT/empty")" = "false" ]

# flags assembly
FLAGS_X11="$(assemble_renderer_flags x11 false)"
case "$FLAGS_X11" in *"--ozone-platform=x11"*) ;; *) exit 1 ;; esac
FLAGS_WL_NVIDIA="$(assemble_renderer_flags wayland true)"
case "$FLAGS_WL_NVIDIA" in *"--ozone-platform=x11"*) ;; *) exit 1 ;; esac
FLAGS_WL="$(assemble_renderer_flags wayland false)"
case "$FLAGS_WL" in *"--enable-wayland-ime"*) ;; *) exit 1 ;; esac
case "$FLAGS_WL" in *"ozone-platform=x11"*) exit 1 ;; esac

# renderer override wins
case "$(assemble_renderer_flags x11 true x11)" in *"--ozone-platform=x11"*) ;; *) exit 1 ;; esac
case "$(assemble_renderer_flags wayland false wayland)" in *"--ozone-platform=wayland"*) ;; *) exit 1 ;; esac

# appimage approval path is a pure string helper
[ -n "$(appimage_approval_path sha256sum /tmp/Foo.AppImage)" ]
case "$(appimage_approval_path sha256sum /tmp/Foo.AppImage)" in *.json) ;; *) exit 1 ;; esac
[ "$(appimage_approval_path sha256sum /tmp/Foo.AppImage)" = "$(appimage_approval_path sha256sum /tmp/Foo.AppImage)" ]
[ "$(appimage_approval_path sha256sum /tmp/Foo.AppImage)" != "$(appimage_approval_path sha256dead /tmp/Foo.AppImage)" ]

# official repo origin detection (codex_origin_is_official returns the grep
# exit code, so these are asserted in if-form under set -e)
if ! codex_origin_is_official '500 https://platform.openai.com/codex/debian stable main amd64 Packages'; then exit 1; fi
if ! codex_origin_is_official '500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages'; then exit 1; fi
if codex_origin_is_official '500 http://evil.example.com/repo stable main amd64 Packages'; then exit 1; fi
if codex_origin_is_official '500 https://evil.example.com/x/platform.openai.com/codex stable main amd64 Packages'; then exit 1; fi
if codex_origin_is_official '500 https://platform.openai.com.evil.com/codex/ stable main amd64 Packages'; then exit 1; fi
if codex_origin_is_official ''; then exit 1; fi

# electron_flags_lines integration: source common-linux.sh in a subshell so
# the test stays hermetic (ELECTRON_FLAGS_PATH is reset at source time, so the
# env overrides are applied on the call itself).
printf -- '--disable-gpu-compositing\n' > "$FLAGS_FILE"
FLAGS_X11_LINES="$(/bin/bash -c '
  . "$1/scripts/common-linux.sh"
  XDG_SESSION_TYPE=x11 ELECTRON_FLAGS_PATH="$2" electron_flags_lines
' _ "$ROOT" "$FLAGS_FILE")"
case "$FLAGS_X11_LINES" in *"--disable-gpu-compositing"*) ;; *) exit 1 ;; esac
case "$FLAGS_X11_LINES" in *"--ozone-platform=x11"*) ;; *) exit 1 ;; esac
FLAGS_WL_OVERRIDE="$(/bin/bash -c '
  . "$1/scripts/common-linux.sh"
  is_nvidia_present() { printf "false"; }
  XDG_SESSION_TYPE=x11 CODEX_RENDERER=wayland ELECTRON_FLAGS_PATH="$2" electron_flags_lines
' _ "$ROOT" "$FLAGS_FILE")"
case "$FLAGS_WL_OVERRIDE" in *"--ozone-platform=wayland"*) ;; *) exit 1 ;; esac
case "$FLAGS_WL_OVERRIDE" in *"ozone-platform=x11"*) exit 1 ;; esac

# invalid renderer override must fail; fail() is normally provided by
# common-linux.sh, so stub it while sourcing linux-launch.sh alone. The call
# runs in a subshell because fail() exits the shell it runs in.
if ! command -v fail >/dev/null 2>&1; then
  fail() { printf 'Dream Skin: %s\n' "$*" >&2; exit 1; }
fi
if ( assemble_renderer_flags wayland false bogus 2>/dev/null ); then exit 1; fi

# deb discovery must prefer the real ELF binary: the official chatgpt deb
# ships /usr/lib/chatgpt (dir), /usr/lib/chatgpt/codex-launcher (sh wrapper
# exec'ing the ELF), and /usr/lib/chatgpt/ChatGPT (the ELF). Picking the dir
# or the wrapper breaks launch and /proc/pid/exe identity. Real-machine
# regression: the installed package's first match in dpkg -L order was the
# directory, and nohup died with permission denied on it.
LAUNCHER_STUB="$(mktemp /tmp/dreamskin-launcher.XXXXXX)"
printf '#!/bin/sh\nexec /usr/lib/chatgpt/ChatGPT "$@"\n' > "$LAUNCHER_STUB"
/bin/chmod 755 "$LAUNCHER_STUB"
if codex_candidate_is_binary /usr/lib/chatgpt; then exit 1; fi
if codex_candidate_is_binary "$LAUNCHER_STUB"; then exit 1; fi
codex_candidate_is_binary /bin/bash \
  || { printf 'ELF detection rejected a real binary\n' >&2; exit 1; }
/bin/rm -f "$LAUNCHER_STUB"

# dpkg -V integrity rule: only missing or modified REGULAR files fail.
# Conffile lines carry a standalone "c" flag column (the official chatgpt
# package ships /etc/apparmor.d/chatgpt as a conffile) and must pass; empty
# output passes; a modified binary or a missing file fails.
[ -z "$(dpkg_verify_regular_file_violations '')" ]
[ -z "$(dpkg_verify_regular_file_violations '??5?????? c /etc/apparmor.d/chatgpt')" ]
VIOLATIONS="$(dpkg_verify_regular_file_violations '??5??????  /usr/lib/chatgpt/ChatGPT')"
case "$VIOLATIONS" in *'/usr/lib/chatgpt/ChatGPT'*) ;; *) exit 1 ;; esac
VIOLATIONS="$(dpkg_verify_regular_file_violations 'missing     /usr/lib/chatgpt/ChatGPT')"
case "$VIOLATIONS" in *'missing'*) ;; *) exit 1 ;; esac
VIOLATIONS="$(dpkg_verify_regular_file_violations '??5?????? c /etc/apparmor.d/chatgpt
??5??????  /usr/lib/chatgpt/ChatGPT
??5?????? c /etc/other')"
case "$VIOLATIONS" in
  *'/usr/lib/chatgpt/ChatGPT'*) ;;
  *) exit 1 ;;
esac
case "$VIOLATIONS" in *apparmor*) exit 1 ;; esac

# Official origin must also be accepted from apt source definitions: real
# installs that have not run `apt update` show only /var/lib/dpkg/status in
# apt-cache policy, yet the official deb822 /etc/apt/sources.list.d/
# chatgpt.sources is configured (verified on Ubuntu 24.04).
APT_FIXTURE="$(mktemp -d /tmp/dreamskin-apt.XXXXXX)"
trap 'rm -rf "$NV_ROOT" "$FLAGS_FILE" "$APT_FIXTURE" "$XDG_STATE_HOME"' EXIT
mkdir -p "$APT_FIXTURE/sources.list.d"
if codex_apt_sources_are_official "$APT_FIXTURE"; then exit 1; fi
/usr/bin/printf '%s\n' 'Types: deb' \
  'URIs: https://persistent.oaistatic.com/codex-app-prod/linux/deb' \
  'Suites: stable' 'Components: main' \
  > "$APT_FIXTURE/sources.list.d/chatgpt.sources"
if ! codex_apt_sources_are_official "$APT_FIXTURE"; then exit 1; fi
/bin/rm -f "$APT_FIXTURE/sources.list.d/chatgpt.sources"
# A hostile repo must not authenticate itself by smuggling the official host
# pattern into a URI path/query (scheme+host anchoring).
/usr/bin/printf '%s\n' 'URIs: https://evil.example.com/repo?mirror=https://persistent.oaistatic.com/codex-app-prod/' \
  > "$APT_FIXTURE/sources.list.d/evil.sources"
if codex_apt_sources_are_official "$APT_FIXTURE"; then exit 1; fi
/bin/rm -f "$APT_FIXTURE/sources.list.d/evil.sources"
/usr/bin/printf '%s\n' 'deb [arch=amd64 signed-by=/k.gpg] https://persistent.oaistatic.com/codex-app-prod/linux/deb stable main' \
  > "$APT_FIXTURE/sources.list.d/chatgpt.list"
if ! codex_apt_sources_are_official "$APT_FIXTURE"; then exit 1; fi
/bin/rm -f "$APT_FIXTURE/sources.list.d/chatgpt.list"
/usr/bin/printf '%s\n' '# commented https://persistent.oaistatic.com/codex-app-prod/linux/deb line' \
  > "$APT_FIXTURE/sources.list"
if codex_apt_sources_are_official "$APT_FIXTURE"; then exit 1; fi
/usr/bin/printf '%s\n' 'deb https://platform.openai.com/codex/debian stable main' > "$APT_FIXTURE/sources.list"
if ! codex_apt_sources_are_official "$APT_FIXTURE"; then exit 1; fi

# The configured-sources fallback is admissible only when apt-cache policy
# shows no repository entry at all (installs that never fetched package
# lists: only /var/lib/dpkg/status shows up). Verified real-machine shape:
# apt-cache policy chatgpt prints just the dpkg status entry.
if ! policy_has_only_dpkg_status 'chatgpt:
  Installed: 26.1212.41730
  Candidate: 26.1212.41730
  Version table:
 *** 26.1212.41730 100
        100 /var/lib/dpkg/status
'; then
  printf 'dpkg-status-only policy must admit the sources fallback\n' >&2
  exit 1
fi
if policy_has_only_dpkg_status 'chatgpt:
  Installed: 26.1212.41730
  Candidate: 26.1212.41730
  Version table:
 *** 26.1212.41730 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
        100 /var/lib/dpkg/status
'; then
  printf 'policy with repository entries must keep the version-level verdict authoritative\n' >&2
  exit 1
fi
if policy_has_only_dpkg_status 'http://plain-http.example/repo stable main'; then
  printf 'http repository entries count as repository evidence\n' >&2
  exit 1
fi
if policy_has_only_dpkg_status ''; then
  printf 'empty policy output must not admit the fallback\n' >&2
  exit 1
fi

# The version-table section match must be a STRING comparison: pure-numeric
# looking versions compare equal as awk strnums ("1.1" == "1.10"), so the
# official 1.1 section would otherwise authenticate an installed 1.10 served
# only by a third-party repository.
if installed_codex_origin_is_official 'chatgpt:
  Installed: 1.10
  Candidate: 2.0
  Version table:
     2.0 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
 *** 1.10 500
        500 https://untrusted.example/repo stable/main amd64 Packages
        100 /var/lib/dpkg/status
     1.1 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
' '1.10'; then
  printf 'a numeric-looking installed version must not be authenticated by a different official version\n' >&2
  exit 1
fi

# Stale official installs: the official apt repository only keeps the latest
# release, so an official install that has not upgraded yet shows its version
# only under /var/lib/dpkg/status once a newer release exists (real-machine
# shape: installed 26.1212.41730, official candidate 26.1215.22330). It is
# admitted; third-party entries for the exact installed version, versions
# newer than every official-served one, policies without any official
# version and policies without the installed section stay rejected.
if ! installed_codex_is_stale_official 'chatgpt:
  Installed: 26.1212.41730
  Candidate: 26.1215.22330
  Version table:
 *** 26.1215.22330 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
 *** 26.1212.41730 100
        100 /var/lib/dpkg/status
' '26.1212.41730'; then
  printf 'stale official install must be admitted\n' >&2
  exit 1
fi
if installed_codex_is_stale_official 'chatgpt:
  Installed: 1.0
  Candidate: 2.0
  Version table:
     2.0 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
 *** 1.0 500
        500 https://untrusted.example/repo stable/main amd64 Packages
        100 /var/lib/dpkg/status
' '1.0'; then
  printf 'a third-party entry for the installed version must stay rejected\n' >&2
  exit 1
fi
if installed_codex_is_stale_official 'chatgpt:
  Installed: 30.0
  Candidate: 26.1215.22330
  Version table:
 *** 26.1215.22330 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
 *** 30.0 100
        100 /var/lib/dpkg/status
' '30.0'; then
  printf 'an installed version newer than every official version must stay rejected\n' >&2
  exit 1
fi
if installed_codex_is_stale_official 'chatgpt:
  Installed: 1.0
  Candidate: 1.0
  Version table:
 *** 1.0 100
        100 /var/lib/dpkg/status
' '1.0'; then
  printf 'policy without any official version must stay rejected\n' >&2
  exit 1
fi
if installed_codex_is_stale_official 'chatgpt:
  Installed: 1.0
  Candidate: 2.0
  Version table:
     2.0 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
' '1.0'; then
  printf 'policy without the installed version section must stay rejected\n' >&2
  exit 1
fi
if installed_codex_is_stale_official 'chatgpt:
  Installed: 1.0
  Candidate: 1.0
  Version table:
 *** 1.0 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
        100 /var/lib/dpkg/status
' '1.0'; then
  printf 'official service of the installed version belongs to the primary gate, not the stale helper\n' >&2
  exit 1
fi
if installed_codex_is_stale_official '' '1.0'; then
  printf 'empty policy output must stay rejected\n' >&2
  exit 1
fi
if installed_codex_is_stale_official 'chatgpt:' ''; then
  printf 'missing installed version must stay rejected\n' >&2
  exit 1
fi
# Version comparison must follow dpkg ordering, not string order: 26.9 is
# older than 26.10 even though "26.9" > "26.10" lexicographically.
if ! installed_codex_is_stale_official 'chatgpt:
  Installed: 26.9.100
  Candidate: 26.10.1
  Version table:
 *** 26.10.1 500
        500 https://persistent.oaistatic.com/codex-app-prod/linux/deb stable/main amd64 Packages
 *** 26.9.100 100
        100 /var/lib/dpkg/status
' '26.9.100'; then
  printf 'version comparison must use dpkg semantics (26.9 < 26.10)\n' >&2
  exit 1
fi

# verify_codex_install wiring guards: the deb path must fall back to the
# configured apt sources gated on the dpkg-status-only condition, and the
# integrity verdict must come from the regular-file violation filter
# (conffiles pass).
/usr/bin/grep -Fq 'policy_has_only_dpkg_status "$policy_output" && codex_apt_sources_are_official' "$ROOT/scripts/linux-launch.sh"
/usr/bin/grep -Fq 'dpkg_verify_regular_file_violations "$integrity_output"' "$ROOT/scripts/linux-launch.sh"
/usr/bin/grep -Fq 'installed_codex_is_stale_official "$policy_output" "$installed_version"' "$ROOT/scripts/linux-launch.sh"

printf 'linux-launch tests passed\n'
