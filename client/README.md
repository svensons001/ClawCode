# ClawCode Client

Desktop shell around the cowork frontend. On start it:

1. looks for the engine (`clawcode`) and starts it on `127.0.0.1:4399` when needed
2. serves the UI from `web/` on a free local port
3. proxies `/rpc/*` to the engine – the basic auth stays in the main process
4. opens a window with the UI

## Develop

```sh
cd client
bun install          # or npm install
./node_modules/.bin/electron .
```

The engine is looked up in this order: `CLAWCODE_BIN`, the engine bundled in the
AppImage (`resources/engine/clawcode`), then `clawcode` from `PATH`. The server
password lives in `~/.config/clawcode/server-password` and is created on first
start.

## Build an AppImage

```sh
cd client
bun run dist         # prepares the engine, then runs electron-builder
# result: dist/ClawCode-<version>-x86_64.AppImage (~236 MB)
```

`scripts/prepare-engine.sh` builds the engine from `../packages/cli` if needed
and copies it to `engine/clawcode`; `package.json` ships it as `extraResources`.
The AppImage is self-contained: it does not need ClawCode installed.

## Install for the current user

```sh
bun run install-desktop
# -> ~/AppImages/clawcode/ClawCode-<version>-x86_64.AppImage
# -> ~/.local/share/applications/clawcode.desktop + icon
```

## Settings and the config file

The settings panel talks to the engine for models, agents, credentials and
permissions. Credential values are redacted inside the main process before the
window sees them – the UI only shows that a key exists. MCP servers need the config file, because the engine's MCP endpoint
only changes the running process. The client therefore serves
`GET/POST /api/config-file`: it asks the engine which config document is in use,
returns its text, and writes it back (with a `.bak-clawcode-<timestamp>` backup)
before reloading the location.

Agents are edited the same way, because `steps`, `system`, `hidden`, `disabled`
and permission rules only exist in the config file: the Agents tab shows every
agent the engine knows, with model, mode, step limit, description, instructions
and its permission rules (allow, ask, deny). One "utility model" covers the
internal agents `title`, `summary` and `compaction` – the small jobs that should
not run on the expensive model. `web/agent-config.mjs` holds that shape as pure
functions, so the panel and the file cannot drift apart; `node --test
web/agent-config.test.mjs` covers it.

## Obsidian

A vault is a folder of Markdown files, so the client reads and writes it directly
instead of talking to the Obsidian app. The Obsidian tab shows the vault path, how
many notes it holds, the recent ones, and appends a line to today's note
(`<vault>/Journal/YYYY-MM-DD.md`) – one `- HH:MM text` bullet per entry.

The path and the daily folder live in `~/.config/clawcode/obsidian.json`.
Clowys vault `OpenClaw-Memory` on the node is linked over sshfs into
`~/Obsidian/OpenClaw-Memory` (systemd user unit `clowy-vault.service`), so both
apps work on the same files.

## Database

On start the client points `OPENCODE_DB` at
`~/.local/share/opencode/opencode.db` unless it is set already – the same
database the CLI uses. Without it the engine would create an empty channel
database (`opencode-main.db`) and show no history. If another engine uses the
same file at the same time, SQLite handles it through WAL and locks.

## Updates

The AppImage updates itself. Every release carries `latest.json` next to the
binary, reachable at a stable URL:

    https://github.com/svensons001/ClawCode/releases/latest/download/latest.json

The client asks it on start, compares versions and shows an "Update" button in the
sidebar (progress while downloading, then "Restart"). The new file is checked
against `sha256` and renamed over `~/AppImages/clawcode/ClawCode.AppImage`; a rename
over a running AppImage is safe because the process keeps its own inode, so the
next start runs the new build.

Delta downloads are prepared: releases also carry `<AppImage>.zsync`, and the
client tries `zsync` first (measured: 3,681 bytes instead of 236 MB on a
range-capable host). GitHub answers asset URLs with a redirect and zsync does not
follow those, so against GitHub the client falls back to the full download. A
small update server without redirects would enable deltas; `CLAWCODE_UPDATE_URL`
points the client at any other channel.

## Releases

`bun run release` is the whole path: secret check on the repository, build,
secret check on the packaged AppImage (patterns plus the keys this machine holds),
UI smoke test, then the checksum. Upload only what this script produced; it aborts
on any finding.



Built AppImages are published as GitHub release assets, not committed – a single
file above 100 MB is rejected by git. `bun run dist` builds, then:

```sh
# asset zu einem Tag hochladen (Token aus dem askpass-Setup)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/octet-stream" \
  --data-binary @dist/ClawCode-<version>-x86_64.AppImage \
  "https://uploads.github.com/repos/svensons001/ClawCode/releases/<id>/assets?name=ClawCode-<version>-x86_64.AppImage"
```

## State

- Window, engine start, proxy, external links in the system browser: working
- Tested: start from the source tree; the built AppImage (`0.1.0`, 236 MB) started
  without ClawCode in `PATH` – engine from the AppImage, 32 sessions, transcript loaded
- Open: taskbar icon check, auto-update
