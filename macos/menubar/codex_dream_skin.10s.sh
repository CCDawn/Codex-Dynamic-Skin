#!/bin/bash

# SwiftBar plugin — dynamic theme list from themes/ + images/ drop folder.

# <swiftbar.hideAbout>true</swiftbar.hideAbout>
# <swiftbar.hideRunInTerminal>true</swiftbar.hideRunInTerminal>
# <swiftbar.hideLastUpdated>true</swiftbar.hideLastUpdated>
# <swiftbar.hideDisablePlugin>true</swiftbar.hideDisablePlugin>
# <swiftbar.hideSwiftBar>false</swiftbar.hideSwiftBar>

set +e

# 18 px black-and-transparent DreamSkin silhouette, matching the native status item.
# Embed the PNG so the plugin can still show it when the engine is missing.
DREAMSKIN_TEMPLATE='iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAYAAABWzo5XAAAA5UlEQVR4AczR2RHCMAwEUENjQGVAZVAaep5R0OQiHB9kspYt7a7kZN9+9PyN0TEuBO3biW5hdA98bGSKweQdI0IgTjj3abYYIadQdAbaSyzXQH/XvhFBiju5LCYZTOTXjJjgjGGS0zi5ZHQuRN2BeBf5nKRyZv8agq6haSIDYNbiySvH9vnOTUSMQZzdiTVwXXDOGu5kIiSdmYgEcqCBM6G6OCAnQtBRF6RqopYCed9JzFyPaaTARFRgagp7OeYMRLkJ0khBZ2DgGmlAbI+ziGp0CBaYjBheGoSmv9WIARBDJ2xdHgAAAP//SlcZggAAAAZJREFUAwAo1zIl/VZPPAAAAABJRU5ErkJggg=='

print_menu_bar_title() {
  printf '%s | templateImage=%s\n' "$1" "$DREAMSKIN_TEMPLATE"
}

menu_text() {
  LC_ALL=C /usr/bin/printf '%s' "$1" \
    | LC_ALL=C /usr/bin/tr '\000-\037\177|' ' ' \
    | /usr/bin/cut -c1-120
}

swiftbar_attribute_path_safe() {
  case "$1" in
    ''|*'|'*|*'"'*|*'\'*) return 1 ;;
  esac
  if LC_ALL=C /usr/bin/printf '%s' "$1" | LC_ALL=C /usr/bin/grep -q '[[:cntrl:]]'; then
    return 1
  fi
  return 0
}

print_menu_line() {
  local attributes="$1" format="$2"
  [ "$MENU_LANGUAGE" = "zh" ] && format="$3"
  shift 3
  # The format is supplied by the plugin, with theme names passed as arguments.
  printf -- "$format" "$@"
  printf '%s\n' "$attributes"
}

ENGINE="${CODEX_DREAM_SKIN_ENGINE:-$HOME/.codex/codex-dream-skin-studio}"
if [ ! -d "$ENGINE/scripts" ]; then
  HERE="$(cd "$(dirname "$0")" && pwd -P)"
  [ -d "$HERE/../scripts" ] && ENGINE="$(cd "$HERE/.." && pwd -P)"
fi
if ! swiftbar_attribute_path_safe "$ENGINE"; then
  print_menu_bar_title 'Skin ?'
  echo "---"
  echo "Engine path contains unsupported SwiftBar characters"
  exit 0
fi

SCRIPTS="$ENGINE/scripts"
MENU_LANGUAGE="en"
if [ -r "$SCRIPTS/localization-macos.sh" ]; then
  . "$SCRIPTS/localization-macos.sh"
  MENU_LANGUAGE="$(dreamskin_language)"
fi
APPLY="$SCRIPTS/apply-from-menubar-macos.sh"
START="$SCRIPTS/start-dream-skin-macos.sh"
PAUSE="$SCRIPTS/pause-dream-skin-macos.sh"
CUSTOMIZE="$SCRIPTS/customize-theme-macos.sh"
RESTORE="$SCRIPTS/restore-dream-skin-macos.sh"
STATUS="$SCRIPTS/status-dream-skin-macos.sh"
SWITCH="$SCRIPTS/switch-theme-macos.sh"
LOAD_IMG="$SCRIPTS/load-image-theme-macos.sh"
[ -x "$APPLY" ] || APPLY="$START"

STATE_ROOT="$HOME/Library/Application Support/CodexDreamSkinStudio"
THEMES_ROOT="$STATE_ROOT/themes"
IMAGES_DIR="$STATE_ROOT/images"
/bin/mkdir -p "$THEMES_ROOT" "$IMAGES_DIR" 2>/dev/null

if [ ! -x "$START" ] && [ ! -x "$APPLY" ]; then
  print_menu_bar_title 'Skin ?'
  echo "---"
  print_menu_line '' 'Engine missing' '引擎缺失'
  exit 0
fi

TITLE="Skin unavailable"
UNSET_THEME='(unset)'
if [ "$MENU_LANGUAGE" = "zh" ]; then
  TITLE="Skin 异常"
  UNSET_THEME='（未设置）'
fi
THEME_LINE=""
APPLIED_THEME_LINE=""
CODEX_LINE="false"
SESSION_LINE="unknown"
OPERATION_LINE=""
OPERATION_MESSAGE_LINE=""

if [ -x "$STATUS" ]; then
  while IFS= read -r line; do
    case "$line" in
      session=*) SESSION_LINE="${line#session=}" ;;
      label=*) TITLE="${line#label=}" ;;
      operation=*) OPERATION_LINE="${line#operation=}" ;;
      operation_message=*) OPERATION_MESSAGE_LINE="${line#operation_message=}" ;;
      codex=*) CODEX_LINE="${line#codex=}" ;;
      theme=*) THEME_LINE="${line#theme=}" ;;
      applied_theme=*) APPLIED_THEME_LINE="${line#applied_theme=}" ;;
    esac
  done < <("$STATUS" 2>/dev/null)
fi
THEME_MENU_LINE="$(menu_text "$THEME_LINE")"
APPLIED_THEME_MENU_LINE="$(menu_text "$APPLIED_THEME_LINE")"
OPERATION_MESSAGE_MENU_LINE="$(menu_text "$OPERATION_MESSAGE_LINE")"
BUSY="false"
case "$OPERATION_LINE" in applying|pausing) BUSY="true" ;; esac

print_menu_bar_title "$TITLE"
echo "---"
if [ "$OPERATION_LINE" = "applying" ]; then
  print_menu_line ' | color=#3568a8' 'Applying: %s' '正在应用：%s' "${THEME_MENU_LINE:-$UNSET_THEME}"
else
  case "$SESSION_LINE" in
    active)
      [ -n "$APPLIED_THEME_MENU_LINE" ] || APPLIED_THEME_MENU_LINE="$THEME_MENU_LINE"
      print_menu_line ' | color=#667085' 'Applied: %s' '已应用：%s' "${APPLIED_THEME_MENU_LINE:-$UNSET_THEME}"
      if [ -n "$THEME_MENU_LINE" ] && [ "$THEME_MENU_LINE" != "$APPLIED_THEME_MENU_LINE" ]; then
        print_menu_line ' | color=#667085' 'Selected: %s (pending apply)' '已选主题：%s（待应用）' "$THEME_MENU_LINE"
      fi
      ;;
    *)
      print_menu_line ' | color=#667085' 'Selected: %s (not applied)' '已选主题：%s（未应用）' "${THEME_MENU_LINE:-$UNSET_THEME}"
      ;;
  esac
fi
if [ -n "$OPERATION_MESSAGE_MENU_LINE" ]; then
  case "$OPERATION_LINE" in
    failed) OPERATION_COLOR="#b4233a" ;;
    applying|pausing) OPERATION_COLOR="#3568a8" ;;
    success|paused) OPERATION_COLOR="#287a4b" ;;
    *) OPERATION_COLOR="#667085" ;;
  esac
  /usr/bin/printf '%s\n' "$OPERATION_MESSAGE_MENU_LINE | color=$OPERATION_COLOR"
fi
if [ "$CODEX_LINE" = "true" ]; then
  print_menu_line ' | color=#667085' 'Codex: Open' 'Codex：已打开'
else
  print_menu_line ' | color=#b54708' 'Codex: Closed' 'Codex：未打开'
fi

echo "---"
case "$OPERATION_LINE" in
  applying|pausing)
    print_menu_line ' | color=#98a2b3' 'Working…' '正在处理…'
    ;;
  *)
    case "$SESSION_LINE" in
      active)
        # Same pair as Windows tray when running: re-apply + pause (live remove).
        print_menu_line " | bash=\"$APPLY\" terminal=false refresh=true" 'Reapply skin' '重新应用皮肤'
        print_menu_line " | bash=\"$PAUSE\" terminal=false refresh=true" 'Pause skin' '暂停皮肤'
        ;;
      paused)
        # Same resume affordance as Windows tray "继续显示皮肤": clear pause and apply.
        print_menu_line " | bash=\"$APPLY\" terminal=false refresh=true" 'Resume skin' '继续显示皮肤'
        ;;
      stale|unknown)
        print_menu_line " | bash=\"$APPLY\" terminal=false refresh=true" 'Repair and apply' '修复并应用'
        ;;
      *)
        print_menu_line " | bash=\"$APPLY\" terminal=false refresh=true" 'Apply skin' '应用皮肤'
        ;;
    esac
    ;;
esac
if [ "$BUSY" = "true" ]; then
  print_menu_line ' | color=#98a2b3' 'Choose background image…' '换一张背景图…'
else
  print_menu_line " | bash=\"$CUSTOMIZE\" terminal=false refresh=true" 'Choose background image…' '换一张背景图…'
fi

# Dynamic: saved theme packs
print_menu_line '' 'Saved themes' '已保存的主题'
theme_count=0
if [ -d "$THEMES_ROOT" ]; then
  for dir in "$THEMES_ROOT"/*; do
    [ -d "$dir" ] || continue
    [ -f "$dir/theme.json" ] || continue
    tid="$(/usr/bin/basename "$dir")"
    case "$tid" in ''|.*|*[!A-Za-z0-9._-]*) continue ;; esac
    [ "${#tid}" -le 80 ] || continue
    tname="$(/usr/bin/plutil -extract name raw -o - "$dir/theme.json" 2>/dev/null)"
    [ -n "$tname" ] || tname="$tid"
    mark=""
    [ "$tname" = "$THEME_LINE" ] && mark=" ✓"
    tname="$(menu_text "$tname")"
    if [ "$BUSY" = "true" ]; then
      /usr/bin/printf '%s\n' "-- $tname$mark | color=#98a2b3"
    else
      /usr/bin/printf '%s\n' \
        "-- $tname$mark | bash=\"$SWITCH\" param1=\"--id\" param2=\"$tid\" terminal=false refresh=true"
    fi
    theme_count=$((theme_count + 1))
  done
fi
if [ "$theme_count" -eq 0 ]; then
  print_menu_line ' | color=#888888' '-- (Choose an image to save a theme)' '-- （还没有，换图后会自动出现）'
fi

# Dynamic: pure images dropped into images/
print_menu_line '' 'Images folder' '图片文件夹'
img_count=0
if [ -d "$IMAGES_DIR" ]; then
  # shellcheck disable=SC2012
  for img in "$IMAGES_DIR"/*; do
    [ -f "$img" ] || continue
    case "$img" in
      *.png|*.PNG|*.jpg|*.JPG|*.jpeg|*.JPEG|*.webp|*.WEBP) ;;
      *) continue ;;
    esac
    base="$(/usr/bin/basename "$img")"
    swiftbar_attribute_path_safe "$base" || continue
    display_base="$(menu_text "$base")"
    if [ "$BUSY" = "true" ]; then
      /usr/bin/printf '%s\n' "-- $display_base | color=#98a2b3"
    else
      /usr/bin/printf '%s\n' \
        "-- $display_base | bash=\"$LOAD_IMG\" param1=\"--from-library\" param2=\"$base\" terminal=false refresh=true"
    fi
    img_count=$((img_count + 1))
  done
fi
if [ "$img_count" -eq 0 ]; then
  print_menu_line ' | color=#888888' '-- (Put background images in the images folder)' '-- （把纯背景图放进 images 文件夹）'
fi
print_menu_line " | bash=\"/usr/bin/open\" param1=\"$IMAGES_DIR\" terminal=false" '-- Open images folder' '-- 打开图片文件夹'

echo "---"
if [ "$BUSY" = "true" ]; then
  print_menu_line ' | color=#98a2b3' 'Restore original appearance' '完全恢复'
else
  print_menu_line " | bash=\"$RESTORE\" param1=\"--restore-base-theme\" param2=\"--restart-codex\" terminal=false refresh=true" \
    'Restore original appearance' '完全恢复'
fi
echo "---"
print_menu_line ' | refresh=true' 'Refresh' '刷新'
