#!/bin/sh
# Smoke check for the built AppImage: the UI must actually load.
# Catches the class of bug where a module is served with the wrong content type
# and the whole frontend stays dead.
set -e
APP=$(ls -1 dist/ClawCode-*-x86_64.AppImage 2>/dev/null | sort | tail -1)
[ -n "$APP" ] || { echo "keine AppImage in client/dist"; exit 1; }

PORT=${1:-45999}
LOG=$(mktemp)

# Needs a display: the app is an Electron window even when we only test its HTTP side.
export DISPLAY="${DISPLAY:-:0}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if [ -z "$XAUTHORITY" ]; then
  XAUTHORITY=$(ls "$XDG_RUNTIME_DIR" 2>/dev/null | grep -m1 '^xauth_' | sed "s|^|$XDG_RUNTIME_DIR/|")
  export XAUTHORITY
fi
OPENCODE_PASSWORD=$(cat "$HOME/.config/clawcode/server-password" 2>/dev/null || echo smoketest) \
  "$APP" --appimage-extract-and-run --ozone-platform=x11 --no-sandbox >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT
sleep 12

URL=$(grep -oE "127.0.0.1:[0-9]+/" "$LOG" | head -1 | cut -d: -f2 | tr -d /)
[ -n "$URL" ] || { echo "FEHLER: keine Oberflaeche im Log"; tail -5 "$LOG"; exit 1; }

fail=0
for file in / /app.js /ui.mjs /settings.js /agent-config.mjs /changes.js /models.js /terminal.js /markdown.js /voice-pass.mjs /styles.css; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$URL$file")
  type=$(curl -sI "http://127.0.0.1:$URL$file" | awk -F': ' 'tolower($1)=="content-type"{print $2}' | tr -d '\r')
  case "$file" in
    *.mjs|*.js) expect="text/javascript" ;;
    *.css) expect="text/css" ;;
    *) expect="" ;;
  esac
  status="ok"
  [ "$code" = "200" ] || { status="HTTP $code"; fail=1; }
  if [ -n "$expect" ]; then
    case "$type" in "$expect"*) ;; *) status="content-type $type"; fail=1 ;; esac
  fi
  printf "  %-16s %s\n" "$file" "$status"
done

[ $fail -eq 0 ] && echo "Oberflaeche laedt vollstaendig" || { echo "FEHLER: siehe oben"; exit 1; }
