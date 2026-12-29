#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
export LC_ALL=C
TMP="$(/usr/bin/mktemp -d /tmp/dreamskin-theme-menu.XXXXXX)"
trap '/bin/rm -rf "$TMP"' EXIT

TEST_HOME="$TMP/home"
TEST_STATE="$TMP/state"
XDG_CONFIG_HOME="$TMP/config"
XDG_DATA_HOME="$TMP/data"
CODEX_HOME="$TMP/codex"
export HOME="$TEST_HOME"
export XDG_STATE_HOME="$TEST_STATE"
export XDG_CONFIG_HOME XDG_DATA_HOME CODEX_HOME
/usr/bin/mkdir -p "$TEST_HOME" "$TEST_STATE" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$CODEX_HOME"

ENGINE="$TMP/engine"
/usr/bin/mkdir -p "$ENGINE/scripts"
/bin/cp "$ROOT"/scripts/*.sh "$ENGINE/scripts/"

/usr/bin/cat > "$ENGINE/scripts/switch-theme-linux.sh" <<'STUB'
#!/bin/bash
printf 'CALL switch-theme-linux.sh %s\n' "$*" >> "$DREAMSKIN_CALL_LOG"
printf 'CALL switch-theme-linux.sh %s\n' "$*"
STUB
/usr/bin/cat > "$ENGINE/scripts/start-dream-skin-linux.sh" <<'STUB'
#!/bin/bash
printf 'CALL start-dream-skin-linux.sh %s\n' "$*" >> "$DREAMSKIN_CALL_LOG"
printf 'CALL start-dream-skin-linux.sh %s\n' "$*"
STUB
/bin/chmod 755 "$ENGINE/scripts/switch-theme-linux.sh" "$ENGINE/scripts/start-dream-skin-linux.sh"

THEMES="$TEST_STATE/codex-dream-skin/themes"
/usr/bin/mkdir -p "$THEMES/demo-a" "$THEMES/demo.b"
/usr/bin/printf '%s\n' '{"id":"demo-a","name":"Demo A"}' \
  > "$THEMES/demo-a/theme.json"
/usr/bin/printf '%s\n' '{"id":"demo.b","name":"Demo B"}' \
  > "$THEMES/demo.b/theme.json"
CALL_LOG="$TMP/calls.log"

run_menu() {
  local input="$1"
  local state_root="$2"
  : > "$CALL_LOG"
  printf '%b' "$input" | \
    XDG_STATE_HOME="$state_root" DREAMSKIN_CALL_LOG="$CALL_LOG" \
    /bin/bash -c 'source "$1/scripts/dreamskin.sh" --self-test-source; menu_loop' _ "$ENGINE" 2>&1
}

out="$(run_menu '5\n2\n0\n' "$TEST_STATE")"
/usr/bin/grep -Fq ' 1  demo-a  Demo A' <<< "$out" \
  || { printf 'numbered theme list missing first entry\n' >&2; exit 1; }
/usr/bin/grep -Fq ' 2  demo.b  Demo B' <<< "$out" \
  || { printf 'numbered theme list missing second entry\n' >&2; exit 1; }
/usr/bin/grep -Fq ' 0  返回' <<< "$out" \
  || { printf 'theme picker missing cancel entry\n' >&2; exit 1; }
[ "$(/usr/bin/cat "$CALL_LOG")" = 'CALL switch-theme-linux.sh --id demo.b' ] \
  || { printf 'menu selection did not invoke exactly one theme switch: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

out="$(run_menu '5\n1\n0\n' "$TEST_STATE")"
[ "$(/usr/bin/cat "$CALL_LOG")" = 'CALL switch-theme-linux.sh --id demo-a' ] \
  || { printf 'menu selection did not invoke the first saved theme: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

out="$(run_menu '5\n0\n0\n' "$TEST_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'theme picker cancel still invoked a script: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

out="$(run_menu '5\nabc\n0\n' "$TEST_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'non-numeric theme selection invoked a script\n' >&2; exit 1; }
/usr/bin/grep -Fq '无效选择：abc' <<< "$out" \
  || { printf 'non-numeric theme selection did not report invalid input\n' >&2; exit 1; }

out="$(run_menu '5\n3\n0\n' "$TEST_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'out-of-range theme selection invoked a script\n' >&2; exit 1; }
/usr/bin/grep -Fq '无效选择：3' <<< "$out" \
  || { printf 'out-of-range theme selection did not report invalid input\n' >&2; exit 1; }

EMPTY_STATE="$TMP/empty-state"
/usr/bin/mkdir -p "$EMPTY_STATE"
out="$(run_menu '5\n0\n' "$EMPTY_STATE")"
[ ! -s "$CALL_LOG" ] \
  || { printf 'empty theme list invoked a script\n' >&2; exit 1; }
/usr/bin/grep -Fq '还没有已保存的主题' <<< "$out" \
  || { printf 'empty theme list did not explain that there are no themes\n' >&2; exit 1; }

: > "$CALL_LOG"
out="$(XDG_STATE_HOME="$TEST_STATE" DREAMSKIN_CALL_LOG="$CALL_LOG" \
  /bin/bash "$ENGINE/scripts/dreamskin.sh" theme list 2>&1)"
/usr/bin/grep -Fq ' demo-a  Demo A' <<< "$out" \
  || { printf 'theme list CLI no longer lists saved themes\n' >&2; exit 1; }
[ ! -s "$CALL_LOG" ] \
  || { printf 'theme list CLI invoked a switch or launch script\n' >&2; exit 1; }

out="$(XDG_STATE_HOME="$TEST_STATE" DREAMSKIN_CALL_LOG="$CALL_LOG" \
  /bin/bash "$ENGINE/scripts/dreamskin.sh" theme apply demo-a 2>&1)"
[ "$(/usr/bin/cat "$CALL_LOG")" = 'CALL switch-theme-linux.sh --id demo-a' ] \
  || { printf 'theme apply must delegate once to switch-theme without an extra launch: %s\n' "$(/usr/bin/cat "$CALL_LOG")" >&2; exit 1; }

# Exercise the launcher as packaged, with only the redistributable preset
# directory. Start and switch are recorded so these checks never open Codex.
cp -a "$ROOT/assets" "$ENGINE/"
mkdir -p "$ENGINE/presets" "$TMP/bin"
cp -a "$ROOT/presets/preset-gothic-void-crusade" "$ENGINE/presets/"
ln -s "$ENGINE/scripts/dreamskin.sh" "$TMP/bin/dreamskin"
cp "$ROOT"/scripts/*.mjs "$ENGINE/scripts/"
DEFAULT_ID=preset-arina-hashimoto
GOTHIC_ID=preset-gothic-void-crusade
export DREAMSKIN_CALL_LOG="$CALL_LOG"

: > "$CALL_LOG"
FRESH_LIST="$TMP/fresh list"
out="$(XDG_STATE_HOME="$FRESH_LIST" "$TMP/bin/dreamskin" theme list)"
[ "$out" = "$(printf ' %s  默认（无壁纸）\n %s  Gothic Void Crusade' "$DEFAULT_ID" "$GOTHIC_ID")" ]
[ ! -s "$CALL_LOG" ]
FRESH_ROOT="$FRESH_LIST/codex-dream-skin"
[ ! -e "$FRESH_ROOT/theme" ] && [ ! -e "$FRESH_ROOT/state.json" ]
cmp "$ENGINE/assets/theme.json" "$FRESH_ROOT/themes/$DEFAULT_ID/theme.json"
cmp "$ENGINE/assets/blank.png" "$FRESH_ROOT/themes/$DEFAULT_ID/blank.png"
cmp "$ENGINE/presets/$GOTHIC_ID/background.jpg" "$FRESH_ROOT/themes/$GOTHIC_ID/background.jpg"
[ ! -e "$FRESH_ROOT/themes/$DEFAULT_ID/background.jpg" ]
node "$ENGINE/scripts/injector.mjs" --check-payload --theme-dir "$FRESH_ROOT/themes/$DEFAULT_ID" >/dev/null
node "$ENGINE/scripts/injector.mjs" --check-payload --theme-dir "$FRESH_ROOT/themes/$GOTHIC_ID" >/dev/null

# Two first reads can race, but both must see complete packs and leave no
# abandoned staging directories.
concurrent="$TMP/concurrent"
printf '%s\n' "$out" > "$TMP/first-list"
XDG_STATE_HOME="$concurrent" "$TMP/bin/dreamskin" theme list > "$TMP/parallel-one" &
first_pid=$!
XDG_STATE_HOME="$concurrent" "$TMP/bin/dreamskin" theme list > "$TMP/parallel-two" &
second_pid=$!
wait "$first_pid"
wait "$second_pid"
cmp "$TMP/first-list" "$TMP/parallel-one"
cmp "$TMP/first-list" "$TMP/parallel-two"
[ -z "$(find "$concurrent" -type d -name '.bundled.*' -print)" ]

for selection in 1 2; do
  : > "$CALL_LOG"
  out="$(printf '5\n%s\n0\n' "$selection" | XDG_STATE_HOME="$TMP/menu-$selection" "$TMP/bin/dreamskin")"
  grep -Fq " 1  $DEFAULT_ID  默认（无壁纸）" <<< "$out"
  grep -Fq " 2  $GOTHIC_ID  Gothic Void Crusade" <<< "$out"
  selected_id="$DEFAULT_ID"
  [ "$selection" = 1 ] || selected_id="$GOTHIC_ID"
  [ "$(cat "$CALL_LOG")" = "CALL switch-theme-linux.sh --id $selected_id" ]
done
: > "$CALL_LOG"
XDG_STATE_HOME="$TMP/fresh-apply" "$TMP/bin/dreamskin" themes apply "$GOTHIC_ID" >/dev/null
[ "$(cat "$CALL_LOG")" = "CALL switch-theme-linux.sh --id $GOTHIC_ID" ]
[ -f "$TMP/fresh-apply/codex-dream-skin/themes/$GOTHIC_ID/theme.json" ]

# An existing pack, including a formerly bundled pack, is user data.
printf '{"name":"My Gothic"}\n' > "$FRESH_ROOT/themes/$GOTHIC_ID/theme.json"
mkdir -p "$FRESH_ROOT/themes/preset-midnight-aurora" "$FRESH_ROOT/theme"
printf '{"name":"Saved preset"}\n' > "$FRESH_ROOT/themes/preset-midnight-aurora/theme.json"
printf 'active marker\n' > "$FRESH_ROOT/theme/theme.json"
out="$(XDG_STATE_HOME="$FRESH_LIST" "$TMP/bin/dreamskin" 5 list)"
grep -Fxq " $GOTHIC_ID  My Gothic" <<< "$out"
grep -Fxq ' preset-midnight-aurora  Saved preset' <<< "$out"
[ "$(cat "$FRESH_ROOT/theme/theme.json")" = 'active marker' ]

OUTSIDE="$TMP/outside"
UNSAFE_STATE="$TMP/unsafe"
mkdir -p "$OUTSIDE" "$UNSAFE_STATE/codex-dream-skin"
ln -s "$OUTSIDE" "$UNSAFE_STATE/codex-dream-skin/themes"
if XDG_STATE_HOME="$UNSAFE_STATE" "$TMP/bin/dreamskin" theme list > /dev/null 2>&1; then
  printf 'symlinked library root was accepted\n' >&2
  exit 1
fi
mkdir -p "$TMP/symlinked-state"
ln -s "$OUTSIDE" "$TMP/symlinked-state/codex-dream-skin"
if XDG_STATE_HOME="$TMP/symlinked-state" "$TMP/bin/dreamskin" theme list > /dev/null 2>&1; then
  printf 'symlinked state root was accepted\n' >&2
  exit 1
fi
mkdir -p "$TMP/occupied/codex-dream-skin/themes"
occupied="$TMP/occupied/codex-dream-skin/themes"
ln -s "$OUTSIDE/missing" "$occupied/$DEFAULT_ID"
mkdir "$occupied/$GOTHIC_ID"
XDG_STATE_HOME="$TMP/occupied" "$TMP/bin/dreamskin" theme list >/dev/null
[ -L "$occupied/$DEFAULT_ID" ] && [ ! -e "$occupied/$GOTHIC_ID/theme.json" ]
[ -z "$(ls -A "$OUTSIDE")" ]

# Use mixed metadata followed by a large valid library to detect changes to
# ordering, fallback labels and numbering. Record every Node process.
batch_state="$TMP/batch"
batch="$batch_state/codex-dream-skin/themes"
mkdir -p "$batch"/{bad-json,boundary,id-only,oversized,unsafe-name,skip-fifo,skip-file-link,'skip space'}
printf '{broken\n' > "$batch/bad-json/theme.json"
printf '{"id":"Fallback ID"}\n' > "$batch/id-only/theme.json"
printf '%s\n' '{"name":"Line\u0000A\nB\tC\u001bD\u007fE"}' > "$batch/unsafe-name/theme.json"
printf '{"name":"Ignored"}\n' > "$batch/skip space/theme.json"
mkfifo "$batch/skip-fifo/theme.json"
ln -s "$THEMES/demo-a/theme.json" "$batch/skip-file-link/theme.json"
ln -s "$THEMES/demo.b" "$batch/skip-dir-link"
for name in boundary oversized; do
  json='{"name":"Limit"}'
  size=$((1024 * 1024 - ${#json}))
  [ "$name" = boundary ] || size=$((size + 1))
  printf '%s' "$json" > "$batch/$name/theme.json"
  head -c "$size" /dev/zero | tr '\000' ' ' >> "$batch/$name/theme.json"
done
expected="$TMP/expected"
printf ' bad-json  \n boundary  Limit\n id-only  Fallback ID\n oversized  \n %s  默认（无壁纸）\n %s  Gothic Void Crusade\n' "$DEFAULT_ID" "$GOTHIC_ID" > "$expected"
for number in {001..100}; do
  mkdir "$batch/theme-$number"
  printf '{"name":"Theme %s"}\n' "$number" > "$batch/theme-$number/theme.json"
  printf ' theme-%s  Theme %s\n' "$number" "$number" >> "$expected"
done
printf ' unsafe-name  Line A B C D E\n' >> "$expected"

export REAL_NODE="$(command -v node)" NODE_CALLS="$TMP/node-calls"
cat > "$TMP/bin/count-node" <<'STUB'
#!/bin/bash
printf 'node\n' >> "$NODE_CALLS"
exec "$REAL_NODE" "$@"
STUB
chmod 755 "$TMP/bin/count-node"
NODE="$TMP/bin/count-node" XDG_STATE_HOME="$batch_state" "$TMP/bin/dreamskin" theme > "$TMP/actual"
diff -u "$expected" "$TMP/actual"
[ "$(cat "$NODE_CALLS")" = node ]

: > "$NODE_CALLS"
out="$(NODE="$TMP/bin/count-node" run_menu '5\n107\n0\n' "$batch_state")"
grep -Fq ' 107  unsafe-name  Line A B C D E' <<< "$out"
[ "$(cat "$NODE_CALLS")" = node ]
[ "$(cat "$CALL_LOG")" = 'CALL switch-theme-linux.sh --id unsafe-name' ]

# Restrict PATH to the shell bootstrap dependency to simulate missing Node.
mkdir "$TMP/no-node"
ln -s "$(command -v dirname)" "$TMP/no-node/dirname"
PATH="$TMP/no-node" NODE= XDG_STATE_HOME="$batch_state" "$TMP/bin/dreamskin" theme list > "$TMP/actual"
sed -E 's/^ ([^ ]+)  .*$/ \1  /' "$expected" > "$TMP/expected-ids"
diff -u "$TMP/expected-ids" "$TMP/actual"

PATH="$TMP/no-node" NODE= XDG_STATE_HOME="$TMP/no-node-state" "$TMP/bin/dreamskin" theme list > "$TMP/actual"
printf ' %s  \n %s  \n' "$DEFAULT_ID" "$GOTHIC_ID" > "$TMP/expected-ids"
diff -u "$TMP/expected-ids" "$TMP/actual"

# Run the real background loader and its payload validation. Replace only
# external effects, with both values of the hot-reapply result.
cat >> "$ENGINE/scripts/common-linux.sh" <<'STUB'

notify_user() { :; }
alert_user() { :; }
hot_reapply_theme() {
  printf 'HOT %s\n' "$*" >> "$DREAMSKIN_CALL_LOG"
  [ "$HOT_RESULT" = success ]
}
STUB
image="$ENGINE/presets/$GOTHIC_ID/background.jpg"
hot_call='HOT 9335 8000'
cold_calls="$(printf '%s\n%s' "$hot_call" 'CALL start-dream-skin-linux.sh --port 9335 --restart-existing')"
for entry in 3 bg background; do
  for result in success cold; do
    : > "$CALL_LOG"
    if [ "$entry" = 3 ]; then
      printf '3\n%s\n0\n' "$image" | HOT_RESULT="$result" XDG_STATE_HOME="$TMP/bg-$entry-$result" "$TMP/bin/dreamskin" > "$TMP/bg.log" 2>&1
    else
      printf '%s\n' "$image" | HOT_RESULT="$result" XDG_STATE_HOME="$TMP/bg-$entry-$result" "$TMP/bin/dreamskin" "$entry" > "$TMP/bg.log" 2>&1
    fi
    calls="$hot_call"
    [ "$result" = success ] || calls="$cold_calls"
    [ "$(cat "$CALL_LOG")" = "$calls" ]
  done
done
: > "$CALL_LOG"
printf '\n' | "$TMP/bin/dreamskin" 3 >/dev/null
if printf '%s\n' "$TMP/missing.jpg" | HOT_RESULT=cold "$TMP/bin/dreamskin" bg >/dev/null 2>&1; then
  printf 'invalid image returned success\n' >&2
  exit 1
fi
[ ! -s "$CALL_LOG" ]

printf 'theme menu tests passed\n'
