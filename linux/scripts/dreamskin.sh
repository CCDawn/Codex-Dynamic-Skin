#!/bin/bash

# Dream Skin Linux main entry. No arguments: interactive menu.
# With arguments: subcommand dispatch. Sourceable for tests via --self-test-source.

set -euo pipefail
# Resolve the script's own symlinks: /usr/bin/dreamskin and ~/.local/bin/dreamskin
# are symlinks into the engine tree, so BASH_SOURCE may be the link path.
SCRIPT_DIR="$(cd "$(dirname "$(/usr/bin/readlink -f "${BASH_SOURCE[0]}")")" && pwd -P)"
. "$SCRIPT_DIR/common-linux.sh"
# Desktop Entry Exec quoting for the autostart entry (shell quoting is not
# valid Exec syntax).
. "$SCRIPT_DIR/desktop-entry-linux.sh"

ensure_user_scheme_handler() {
  command -v xdg-mime >/dev/null 2>&1 || return 0
  local current=""
  current="$(xdg-mime query default x-scheme-handler/dreamskin 2>/dev/null || true)"
  [ "$current" = "codex-dream-skin-url.desktop" ] && return 0
  xdg-mime default codex-dream-skin-url.desktop x-scheme-handler/dreamskin >/dev/null 2>&1 || true
}

resolve_command() {
  local input="${1:-}"
  case "$input" in
    start|1) printf 'start' ;;
    pause|2) printf 'pause' ;;
    bg|background|3) printf 'bg' ;;
    import|4) printf 'import' ;;
    theme|themes|5) printf 'theme' ;;
    folder|6) printf 'folder' ;;
    restore|7) printf 'restore' ;;
    gallery|8) printf 'gallery' ;;
    studio|9) printf 'studio' ;;
    autostart|a|A) printf 'autostart' ;;
    animation|motion|m|M) printf 'animation' ;;
    wallpaper|w|W) printf 'wallpaper' ;;
    performance|p|P) printf 'performance' ;;
    doctor|d|D) printf 'doctor' ;;
    update|u|U) printf 'update' ;;
    status) printf 'status' ;;
    community|protocol) printf 'community' ;;
    *) printf '' ;;
  esac
}

render_menu_item() {
  local key="$1"
  local command="$2"
  local label="$3"
  printf '%s' "$key"
}

check_saved_themes_root() {
  local dir
  for dir in "$STATE_ROOT" "$STATE_ROOT/themes"; do
    if [ -L "$dir" ] || { [ -e "$dir" ] && [ ! -d "$dir" ]; }; then
      printf ' 主题库路径必须是普通目录。\n' >&2
      return 1
    fi
  done
}

publish_bundled_theme() (
  local id="$1" stage entry
  shift
  local themes_root="$STATE_ROOT/themes" dest="$STATE_ROOT/themes/$id"
  # Reserve existing names, including incomplete packs and dangling links.
  [ ! -e "$dest" ] && [ ! -L "$dest" ] || return 0
  check_saved_themes_root || return 1
  umask 077
  /bin/mkdir -p -- "$themes_root" || return 1
  stage="$(/usr/bin/mktemp -d -- "$themes_root/.bundled.XXXXXX")" || return 1
  trap '/bin/rm -rf -- "$stage"' EXIT
  for entry in "$@"; do
    [ -f "$entry" ] && [ ! -L "$entry" ] || return 1
    /usr/bin/install -m 600 -- "$entry" "$stage/" || return 1
  done
  # Publish complete directories atomically without replacing a concurrent writer.
  if /bin/mv -nT -- "$stage" "$dest" 2>/dev/null; then
    return 0
  fi
  # Some coreutils versions signal a no-clobber collision as a failure.
  [ -e "$dest" ] || [ -L "$dest" ]
)

seed_saved_themes() {
  local assets="$PROJECT_ROOT/assets" default_id image src id
  local files=()
  [ -f "$assets/theme.json" ] && [ ! -L "$assets/theme.json" ] || return 0
  default_id="$(builtin_default_theme_id 2>/dev/null)" || return 1
  for src in "$PROJECT_ROOT"/presets/preset-*; do
    [ -d "$src" ] && [ ! -L "$src" ] && [ -f "$src/theme.json" ] || continue
    id="${src##*/}"
    [[ "$id" =~ ^preset-[a-zA-Z0-9._-]{1,73}$ ]] && [ "$id" != "$default_id" ] || continue
    publish_bundled_theme "$id" "$src"/* || return 1
  done

  # The no-wallpaper theme owns the default id. Save it without staging an
  # active theme or invoking its apply path just to display the library.
  local dest="$STATE_ROOT/themes/$default_id"
  [ ! -e "$dest" ] && [ ! -L "$dest" ] || return 0
  image="$(LC_ALL=C /usr/bin/sed -n 's/.*"image"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$assets/theme.json" | /usr/bin/head -n 1)" || return 1
  case "$image" in ''|.*|*[!A-Za-z0-9._-]*) return 1 ;; esac
  files=("$assets/theme.json" "$assets/$image")
  if [ -e "$assets/theme.css" ] || [ -L "$assets/theme.css" ]; then
    files+=("$assets/theme.css")
  fi
  publish_bundled_theme "$default_id" "${files[@]}"
}

read_saved_theme_names() {
  local node="$1"
  shift
  printf '%s\0' "$@" | "$node" -e '
    const fs = require("node:fs");
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    const limit = 1024 * 1024;
    const bytes = Buffer.alloc(limit + 1);
    const root = process.argv[1];

    function readName(id) {
      const dir = `${root}/${id}`;
      if (!fs.lstatSync(dir).isDirectory()) return "";
      const fd = fs.openSync(`${dir}/theme.json`, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > limit) return "";
        let length = 0;
        while (length < bytes.length) {
          const count = fs.readSync(fd, bytes, length, bytes.length - length, null);
          if (count === 0) break;
          length += count;
        }
        if (length > limit) return "";
        const theme = JSON.parse(bytes.toString("utf8", 0, length));
        return String(theme.name || theme.id || "").replace(/[\x00-\x1f\x7f]/g, " ");
      } finally {
        fs.closeSync(fd);
      }
    }

    for (const id of fs.readFileSync(0, "utf8").split("\0")) {
      if (!id) continue;
      let name = "";
      try { name = readName(id); } catch {}
      process.stdout.write(name + "\n");
    }
  ' "$STATE_ROOT/themes"
}

saved_themes() {
  local action="$1" node="${NODE:-}" d id index
  local ids=() names=()
  check_saved_themes_root || return 1
  seed_saved_themes || printf ' 无法准备内置主题。\n' >&2
  for d in "$STATE_ROOT"/themes/*; do
    [ -d "$d" ] && [ ! -L "$d" ] && [ -f "$d/theme.json" ] && [ ! -L "$d/theme.json" ] || continue
    id="${d##*/}"
    [[ "$id" =~ ^[a-zA-Z0-9._-]{1,80}$ ]] || continue
    ids+=("$id")
  done
  # Keep the shell's glob order and id-only fallback when Node is unavailable.
  [ -n "$node" ] && [ -x "$node" ] || node="$(command -v node 2>/dev/null || true)"
  if [ "${#ids[@]}" -gt 0 ] && [ -n "$node" ] && [ -x "$node" ]; then
    mapfile -t names < <(read_saved_theme_names "$node" "${ids[@]}" 2>/dev/null)
  fi
  for index in "${!ids[@]}"; do
    if [ "$action" = select ]; then printf ' %d ' "$((index + 1))"; fi
    printf ' %s  %s\n' "${ids[index]}" "${names[index]:-}"
  done
  if [ "${#ids[@]}" -eq 0 ]; then
    printf ' 还没有已保存的主题。先用菜单 4 导入一个。\n'
    return 0
  fi
  [ "$action" = select ] || return 0
  printf ' 0  返回\n 选择 > '
  local choice=""
  read -r choice || { printf '\n'; return 0; }
  case "$choice" in
    ''|0) printf '\n'; return 0 ;;
    *[!0-9]*) printf ' 无效选择：%s\n' "$choice"; return 1 ;;
  esac
  if [ "${#choice}" -gt 6 ]; then
    printf ' 无效选择：%s\n' "$choice"
    return 1
  fi
  local selected_index=$((10#$choice))
  if [ "$selected_index" -lt 1 ] || [ "$selected_index" -gt "${#ids[@]}" ]; then
    printf ' 无效选择：%s\n' "$choice"
    return 1
  fi
  dispatch theme apply "${ids[$((selected_index - 1))]}"
}

menu_loop() {
  local choice=""
  local key=""
  while true; do
    printf '\n Dream Skin (Linux)  v%s\n' "$SKIN_VERSION"
    printf ' 1  启动 Codex 并应用换肤\n'
    printf ' 2  暂停换肤\n'
    printf ' 3  更换背景图…\n'
    printf ' 4  导入主题 ZIP…\n'
    printf ' 5  已保存主题\n'
    printf ' 6  打开主题文件夹\n'
    printf ' 7  一键恢复官方外观\n'
    printf ' 8  主题库 Gallery\n'
    printf ' 9  在线 Studio\n'
    printf ' M  动画背景（极光 / 星空 / 开关 / 节能）\n'
    printf ' W  壁纸浓度（图片壁纸 0-100）\n'
    printf ' P  性能档位（流畅 / 均衡 / 节能）\n'
    printf ' A  开机自启（开/关）\n'
    printf ' D  诊断信息\n'
    printf ' U  检查更新\n'
    printf ' 0  退出\n'
    printf ' 选择 > '
    read -r choice || { printf '\n'; exit 0; }
    # 0 (and a bare Enter) exits the menu before dispatch; resolve_command has
    # no 0 case on purpose so 0 can never resolve to a subcommand.
    case "${choice:-}" in
      ''|0) printf '\n'; exit 0 ;;
    esac
    key="$(resolve_command "${choice:-}")"
    case "$key" in
      '') printf ' 无效选择：%s\n' "$choice"; continue ;;
    esac
    if [ "$key" = "theme" ]; then
      saved_themes select || continue
    else
      dispatch "$key" || continue
    fi
  done
}

dispatch() {
  local key="$1"
  shift || true
  case "$key" in
    start) exec "$SCRIPT_DIR/start-dream-skin-linux.sh" "$@" ;;
    pause) exec "$SCRIPT_DIR/pause-dream-skin-linux.sh" "$@" ;;
    bg)
      local image=""
      printf ' 背景图路径 > '
      read -r image || return 0
      [ -n "$image" ] || { printf ' 未提供路径，已取消。\n'; return 0; }
      # The loader hot-applies the image or starts Codex if needed.
      "$SCRIPT_DIR/load-image-theme-linux.sh" --file "$image"
      ;;
    import)
      local zipfile=""
      printf ' 主题 ZIP 路径 > '
      read -r zipfile || return 0
      [ -n "$zipfile" ] || { printf ' 未提供路径，已取消。\n'; return 0; }
      "$SCRIPT_DIR/import-theme-zip-linux.sh" --file "$zipfile"
      ;;
    theme)
      local sub="${1:-list}"
      case "$sub" in
        list) saved_themes list ;;
        apply)
          local id="${2:-}"
          [ -n "$id" ] || { printf ' 用法：dreamskin theme apply <id>\n'; return 1; }
          check_saved_themes_root || return 1
          if [[ "$id" =~ ^preset-[a-zA-Z0-9._-]{1,73}$ ]] && [ ! -e "$STATE_ROOT/themes/$id" ]; then
            seed_saved_themes || return 1
          fi
          "$SCRIPT_DIR/switch-theme-linux.sh" --id "$id"
          ;;
        *) printf ' 用法：dreamskin theme list|apply <id>\n'; return 1 ;;
      esac
      ;;
    folder) xdg-open "$STATE_ROOT/themes" >/dev/null 2>&1 || printf ' 主题目录：%s\n' "$STATE_ROOT/themes" ;;
    restore) exec "$SCRIPT_DIR/restore-dream-skin-linux.sh" --restore-base-theme --restart-codex ;;
    gallery) xdg-open "https://dreamskin.cc/gallery" >/dev/null 2>&1 || true ;;
    studio) xdg-open "https://dreamskin.cc/studio" >/dev/null 2>&1 || true ;;
    animation)
      if [ "$#" -gt 0 ]; then
        /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" "$@"
        return
      fi
      local animation_choice=""
      printf ' 动画背景设置（当前设置）\n'
      /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" status || return 1
      printf ' 1 极光  2 星空  3 开启  4 关闭  5 节能静止  6 自动节能  0 返回\n 选择 > '
      read -r animation_choice || return 0
      case "$animation_choice" in
        1) /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" preset aurora ;;
        2) /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" preset starfield ;;
        3) /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" on ;;
        4) /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" off ;;
        5) /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" power low ;;
        6) /bin/bash "$SCRIPT_DIR/animated-background-linux.sh" power auto ;;
        ''|0) return 0 ;;
        *) printf ' 无效选择：%s\n' "$animation_choice"; return 1 ;;
      esac
      ;;
    wallpaper)
      if [ "$#" -gt 0 ]; then
        /bin/bash "$SCRIPT_DIR/wallpaper-opacity-linux.sh" "$@"
        return
      fi
      local wallpaper_choice=""
      printf ' 图片壁纸浓度（0–100，输入 reset 恢复默认，留空取消）\n'
      /bin/bash "$SCRIPT_DIR/wallpaper-opacity-linux.sh" status || return 1
      printf ' 浓度 > '
      read -r wallpaper_choice || return 0
      [ -n "$wallpaper_choice" ] || return 0
      if [ "$wallpaper_choice" = reset ]; then
        /bin/bash "$SCRIPT_DIR/wallpaper-opacity-linux.sh" reset
      else
        /bin/bash "$SCRIPT_DIR/wallpaper-opacity-linux.sh" set "$wallpaper_choice"
      fi
      ;;
    performance)
      if [ "$#" -gt 0 ]; then
        /bin/bash "$SCRIPT_DIR/performance-mode-linux.sh" "$@"
        return
      fi
      local performance_choice=""
      printf ' 性能档位（流畅 / 均衡 / 节能）\n'
      /bin/bash "$SCRIPT_DIR/performance-mode-linux.sh" status || return 1
      printf ' 1 流畅  2 均衡  3 节能  4 恢复默认  0 返回\n 选择 > '
      read -r performance_choice || return 0
      case "$performance_choice" in
        1) /bin/bash "$SCRIPT_DIR/performance-mode-linux.sh" smooth ;;
        2) /bin/bash "$SCRIPT_DIR/performance-mode-linux.sh" balanced ;;
        3) /bin/bash "$SCRIPT_DIR/performance-mode-linux.sh" saver ;;
        4) /bin/bash "$SCRIPT_DIR/performance-mode-linux.sh" reset ;;
        ''|0) return 0 ;;
        *) printf ' 无效选择：%s\n' "$performance_choice"; return 1 ;;
      esac
      ;;
    autostart)
      local target="$HOME/.config/autostart/codex-dream-skin.desktop"
      if [ -f "$target" ]; then
        /bin/rm -f "$target"
        printf ' 开机自启已关闭。\n'
      else
        # Exec follows Desktop Entry quoting, not shell quoting: encode the
        # engine path so spaces, quotes, backticks, dollar signs, or percent
        # signs cannot corrupt the entry.
        AUTOSTART_EXEC="$(desktop_exec_arg "$SCRIPT_DIR/dreamskin.sh")" || return 1
        /bin/mkdir -p "$HOME/.config/autostart"
        /usr/bin/printf '%s\n' \
          '[Desktop Entry]' \
          'Type=Application' \
          'Name=Dream Skin' \
          "Exec=/bin/bash $AUTOSTART_EXEC start" \
          'X-GNOME-Autostart-enabled=true' \
          > "$target"
        printf ' 开机自启已开启（%s）。\n' "$target"
      fi
      ;;
    # status-dream-skin-linux.sh has no --doctor flag (it rejects unknown
    # arguments); its default full report IS the diagnostic output.
    doctor) exec "$SCRIPT_DIR/status-dream-skin-linux.sh" "$@" ;;
    update) exec "$SCRIPT_DIR/check-update-linux.sh" "$@" ;;
    status) exec "$SCRIPT_DIR/status-dream-skin-linux.sh" "$@" ;;
    community) exec "$SCRIPT_DIR/community-apply-linux.sh" "$@" ;;
    *) return 1 ;;
  esac
}

main() {
  if [ "${1:-}" = "--self-test-source" ]; then
    return 0
  fi
  # Debian maintainer scripts run as root and cannot set a desktop user's
  # MIME defaults. Register idempotently when the real user invokes Dream Skin.
  ensure_user_scheme_handler
  if [ "$#" -gt 0 ]; then
    local key=""
    # One-click dreamskin:// links bypass resolve_command so dispatch keeps
    # the URL as its argument (the URL-handler desktop entry runs "dreamskin community %u",
    # but a bare "dreamskin dreamskin://apply?..." must work too).
    case "${1:-}" in
      dreamskin://*) dispatch community "$@" || exit 1; return 0 ;;
    esac
    key="$(resolve_command "$1")"
    [ -n "$key" ] || { printf '未知子命令：%s\n' "$1" >&2; exit 2; }
    dispatch "$key" "${@:2}" || exit 1
    return 0
  fi
  menu_loop
}

main "$@"
