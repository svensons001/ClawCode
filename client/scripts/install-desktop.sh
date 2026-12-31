#!/bin/sh
# Installation fuer den angemeldeten Benutzer:
# AppImage nach ~/AppImages/clawcode, Icon und Starter ins Benutzerverzeichnis.
set -e
cd "$(dirname "$0")/.."

APP=$(ls -1 dist/ClawCode-*-x86_64.AppImage 2>/dev/null | sort | tail -1)
[ -n "$APP" ] || { echo "Keine AppImage in client/dist – erst bauen: npm run dist"; exit 1; }

DEST="$HOME/AppImages/clawcode"
mkdir -p "$DEST" "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/512x512/apps"
# Stable name: the updater swaps this file in place, so a versioned name would
# leave the next start on the old build.
rm -f "$DEST"/ClawCode-*.AppImage
# Ein laufendes AppImage ist als FUSE-Mount offen; ein cp darauf scheitert mit
# "busy". Erst daneben schreiben, dann umbenennen - ein rename tauscht nur den
# Verzeichniseintrag und ist auch dann erlaubt.
cp "$APP" "$DEST/ClawCode.AppImage.new"
chmod +x "$DEST/ClawCode.AppImage.new"
mv -f "$DEST/ClawCode.AppImage.new" "$DEST/ClawCode.AppImage"
cp build/icon.png "$HOME/.local/share/icons/hicolor/512x512/apps/clawcode.png"

cat > "$HOME/.local/share/applications/clawcode.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=ClawCode
Comment=ClawCode Cowork - Sitzungen, Verlauf, Eingabe
Exec=$DEST/ClawCode.AppImage --ozone-platform=x11 %U
Icon=clawcode
Terminal=false
Categories=Development;
StartupWMClass=ClawCode
DESKTOP

XDG_MENU_PREFIX=plasma- kbuildsycoca6 >/dev/null 2>&1 || true
echo "Installiert: $DEST/ClawCode.AppImage"
echo "Starter:     $HOME/.local/share/applications/clawcode.desktop"
