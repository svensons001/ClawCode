#!/bin/sh
# ClawCode Cowork starten: Backend (clawcode serve) + Webfrontend
set -e

PWFILE="$HOME/.config/clawcode/server-password"
PORT="${1:-4321}"
BACKEND="http://127.0.0.1:4399"

mkdir -p "$(dirname "$PWFILE")"
if [ ! -f "$PWFILE" ]; then
  head -c 32 /dev/urandom | base64 | tr -d '\n' > "$PWFILE"
  chmod 600 "$PWFILE"
  echo "Neues Serverpasswort erzeugt: $PWFILE"
fi
PW=$(cat "$PWFILE")

if ! curl -sf -u "opencode:$PW" "$BACKEND/api/info" >/dev/null 2>&1; then
  echo "Starte Backend auf 127.0.0.1:4399 …"
  OPENCODE_PASSWORD="$PW" nohup clawcode serve --hostname 127.0.0.1 --port 4399 >/tmp/clawcode-serve.log 2>&1 &
  sleep 8
fi

echo "Starte Webfrontend auf http://127.0.0.1:$PORT"
OPENCODE_PASSWORD="$PW" CLAWCODE_SERVER="$BACKEND" exec bun "$(dirname "$0")/server.ts" --port "$PORT"
