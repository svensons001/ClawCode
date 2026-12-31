#!/bin/sh
# Baut die Engine (falls nötig) und legt sie für die AppImage bereit.
set -e
cd "$(dirname "$0")/.."
SRC="../packages/cli/dist/cli-linux-x64/bin/opencode"
if [ ! -x "$SRC" ]; then
  echo "Engine fehlt, baue sie …"
  ( cd ../packages/cli && bun run script/build.ts --single --skip-web-ui )
fi
mkdir -p engine
cp "$SRC" engine/clawcode
chmod +x engine/clawcode
echo "engine/clawcode bereit: $(du -h engine/clawcode | cut -f1)"
