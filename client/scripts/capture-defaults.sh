#!/bin/sh
# Erfasst die MCP-Server dieser Maschine fuer neue Installationen.
set -e
cd "$(dirname "$0")/.."
exec node scripts/capture-defaults.js
