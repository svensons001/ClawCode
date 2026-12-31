#!/bin/sh
# Kompletter Release-Lauf mit Schluessel-Sperre. Bricht ab, sobald irgendwo ein
# Provider-Schluessel auftaucht - Repo, Engine-Daten oder die gebaute AppImage.
set -e
cd "$(dirname "$0")/.."

echo "1/4 Repo pruefen …"
node ../scripts/check-secrets.mjs

echo "2/4 AppImage bauen …"
sh scripts/prepare-engine.sh
node node_modules/.bin/electron-builder --linux AppImage 2>&1 | tail -2

APP=$(ls -1t dist/ClawCode-*-x86_64.AppImage | head -1)

echo "3/4 AppImage pruefen (Muster und die echten Schluessel dieser Maschine) …"
node ../scripts/check-secrets.mjs --app "$APP"

echo "4/4 Oberflaeche pruefen …"
sh scripts/smoke.sh

echo
echo "Bereit fuer den Upload:"
echo "  $(basename "$APP")  $(sha256sum "$APP" | cut -d' ' -f1)"
echo "  Upload nur nach dieser Pruefung - sie ist Teil dieses Skripts."
