#!/bin/sh
# Erzeugt aus einer gebauten AppImage die Kanal-Dateien:
#   <AppImage>.zsync   - Delta-Index fuer zsync
#   latest.json        - Manifest fuer den Update-Kanal
# Aufruf: make-channel.sh <AppImage> <version> <tag> [notes]
set -e
APP=$1
VERSION=$2
TAG=$3
NOTES=${4:-""}
[ -f "$APP" ] || { echo "AppImage fehlt: $APP"; exit 1; }
NAME=$(basename "$APP")
REPO="svensons001/ClawCode"
URL="https://github.com/$REPO/releases/download/$TAG/$NAME"

echo "zsync-Index erzeugen …"
zsyncmake -u "$URL" -o "$APP.zsync" "$APP" >/dev/null

SHA=$(sha256sum "$APP" | cut -d' ' -f1)
SIZE=$(stat -c%s "$APP")

python3 - "$APP" "$VERSION" "$TAG" "$URL" "$SHA" "$SIZE" "$NOTES" <<'PY'
import json, sys
app, version, tag, url, sha, size, notes = sys.argv[1:8]
manifest = {
    "channel": "stable",
    "version": version,
    "tag": tag,
    "asset": app.split("/")[-1],
    "url": url,
    "zsync": url + ".zsync",
    "sha256": sha,
    "size": int(size),
    "notes": notes,
}
open("latest.json", "w", encoding="utf-8").write(json.dumps(manifest, indent=2) + "\n")
print("latest.json geschrieben")
PY

echo
echo "Zum Hochladen (alle drei, sonst fehlt der Kanal):"
echo "  $(basename "$APP")   $(du -h "$APP" | cut -f1)"
echo "  $(basename "$APP").zsync   $(du -h "$APP.zsync" | cut -f1)"
echo "  latest.json"
