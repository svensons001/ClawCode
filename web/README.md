# ClawCode Cowork – web frontend

A cowork in the browser: the same engine as the CLI, wrapped in the Claw style
(dark navy, silver, rounded cards). No framework, no build step – Bun, HTML, CSS
and a little JavaScript.

## Start

```sh
./web/start.sh            # http://127.0.0.1:4321
./web/start.sh 8080       # another port
```

`start.sh` creates a server password at `~/.config/clawcode/server-password`
(mode 600) on first run, starts the backend (`clawcode serve`, port 4399) if it
is not running yet, and then the frontend. The password never reaches the
browser.

## What the UI does

| Area | Function | Endpoint |
| --- | --- | --- |
| Sidebar | all sessions, newest activity first | `GET /rpc/session` |
| New | create a session and open it | `POST /rpc/session` |
| Transcript | messages with text, collapsible reasoning and tool calls including input and output | `GET /rpc/session/{id}/message` |
| Composer | send a message, Enter sends, Shift+Enter adds a line | `POST /rpc/session/{id}/prompt` |
| Permissions | allow / always / reject a pending request | `POST /rpc/session/{id}/permission/{requestID}/reply` |
| Header | model and context usage (in / out) of the open session | from the session data |
| Live | event stream pushes updates, polling stays as a fallback | `GET /rpc/event` |

Answers are rendered as markdown by `markdown.js`, a small renderer without
dependencies (code, inline code, emphasis, links, headings, lists, quotes,
tables, rules).

## Changes

The "Changes" chip in the header opens a panel with what the agent changed. It
asks the engine's own vcs endpoints, so it shows the same thing the engine sees:

| Part | Source |
| --- | --- |
| file list with status and +/− counts | `GET /rpc/vcs/status` |
| diff per file, 3 lines of context | `GET /rpc/vcs/diff?mode=…&context=3` |
| modes | uncommitted (working), whole branch, last commit |

The directory is the session's location and can be typed over in the panel — a
session started in the home directory can inspect `~/ClawCode` without leaving
the window. The chip carries the number of changed files for the open session.

## Session list

The sidebar searches through the engine (`GET /session?search=…&archived=false`,
debounced 250 ms) and offers two actions per row: rename (inline input, Enter
saves, Escape cancels, the periodic refresh pauses while it is open) and archive
(`PATCH /session/{id} { archived: true }`). Archived sessions leave the list; the
engine keeps them and returns them with `archived=true`.

## Model per session

The model chip in the header is a button: it opens a filterable picker (grouped by
provider) and switches the session's model from that point on. The engine keeps
one model per session, not per message, so that is the granularity it offers.
`web/models.js`.

## Attachments

User messages show their text and their files. Images render inline (up to 6 MB),
text files become a collapsible block, everything else a file card with type and
size. The paperclip in the composer attaches up to ten files: they are read as
data URLs in the browser and sent with `files: [{ uri, name }]`, which is what the
engine's prompt endpoint takes. A session can be opened directly with
`?session=<id>`, which the desktop client uses for deep links.

## Terminal

The "Terminal" chip opens a shell in the session's directory, rendered with
xterm.js (`web/vendor/`). The engine's terminal is a WebSocket that needs basic
auth, which a browser cannot send, so both servers proxy it at
`/pty-ws/<ptyID>?directory=…`: they open the upstream socket with the credentials
and pipe both ways, keeping keystrokes typed before the upstream connection is
open. The engine also sends control frames over the same socket (a NUL-prefixed
cursor frame and a JSON echo of our own input), so `terminal.js` demultiplexes the
stream: JSON control frames are dropped, the rest goes to the terminal.

## Settings

The gear in the sidebar opens a settings panel with its own sections:

| Section | What it does | How |
| --- | --- | --- |
| Voice | second model rewrites finished replies into the agent's voice | own module, see below |
| Models | 64 models grouped by provider, filter box; apply to the open session or set the default for an agent | `POST /rpc/session/{id}/model`, `PATCH /rpc/experimental/config` |
| Agents | every agent with its default model | `PATCH /rpc/experimental/config` |
| Providers & keys | providers, stored keys (label and integration only), add / activate / delete | `GET /rpc/provider`, `/rpc/credential` |
| MCP servers | status, enable/disable, connect/disconnect, add, remove | see below |
| Permissions | saved "always" rules, revoke | `GET/DELETE /rpc/permission/saved` |
| General | shell, experimental switches, engine facts | `PATCH /rpc/experimental/config` |

**Voice pass.** `voice-pass.mjs` rewrites a finished assistant reply with a
second model, so the working model can stay on facts. The module is used by both
servers; settings live in `~/.config/clawcode/voice.json` (`mode`, `model`,
`budgetMs`, `maxRewriteChars`, `maxPerRequest`). The model call goes through the
engine's own `generate` endpoint, so no provider key is involved. Code blocks,
tables, replies with three or more links and anything longer than
`maxRewriteChars` stay verbatim; numbers, links, inline code and paths must
survive a rewrite or the original wins. Every failure fails open and pauses the
pass for 60 s. Rewrites are cached (`~/.cache/clawcode/voice-cache.json`), and a
rewritten reply carries a small "voice" tag that shows the original on click.
`GET /api/voice/state` reports pause, cache size and the last reason.
Tests: `node --test web/voice-pass.test.mjs web/markdown.test.mjs` (17 tests, no
network and no DOM).

**Keys stay in the server process.** `GET /api/credential` would return the stored
provider keys in full, so the proxy replaces every value with
`{ type, redacted: true }` before the browser sees it. The engine keeps them; the
UI only shows that a key exists.

**MCP needs the config file.** The engine's `PUT /experimental/mcp/{server}`
only changes the running process – the entry is gone after a reload. So the
panel edits the config document instead: the local server exposes
`GET/POST /api/config-file` (it asks the engine which path is in use), the panel
merges the entry in the file's own shape (`mcp.<name>` with `enabled`, not the
API shape with `disabled`), writes it, and reloads the location. A backup is
kept as `opencode.json.bak-clawcode-<timestamp>`.

## Structure

```
web/
  start.sh     start backend + frontend
  server.ts    Bun server: serves the files, proxies /rpc/* to /api/*
  index.html   sidebar, header, transcript, composer
  styles.css   Claw style
  app.js       sessions, messages, permissions, sending, live updates
  settings.js  settings panel: models, voice, agents, providers, MCP, permissions, general
  changes.js   changes panel with file list and diff
  models.js    model picker for the open session
  ui.mjs       shared helpers: $, api, esc, fmtNum, timeAgo
  terminal.js  shell panel on the engine's PTY
  vendor/      xterm.js and the fit addon (vendored, no build step)
  voice-pass.mjs  the voice pass, shared by both servers
  markdown.js  markdown renderer
```

The browser only talks to this server (same origin, no CORS). The proxy adds the
basic auth for the backend, so the password stays inside the server process.

## Limits

- **Files, artifacts and diffs:** not shown yet (the engine offers
  `/api/vcs/diff`, `/api/fs/list`, `/api/experimental/artifacts`).
- **Terminal / PTY:** not embedded (`/api/pty` exists but is a piece of its own).
- **Images and attachments** in the transcript are shown as a file note only.
- **Local only:** binds to `127.0.0.1`, never to the network.
