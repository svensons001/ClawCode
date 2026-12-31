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

## Structure

```
web/
  start.sh     start backend + frontend
  server.ts    Bun server: serves the files, proxies /rpc/* to /api/*
  index.html   sidebar, header, transcript, composer
  styles.css   Claw style
  app.js       sessions, messages, permissions, sending, live updates
  markdown.js  markdown renderer
```

The browser only talks to this server (same origin, no CORS). The proxy adds the
basic auth for the backend, so the password stays inside the server process.

## Limits

- **Files, artifacts and diffs:** not shown yet (the engine offers
  `/api/vcs/diff`, `/api/fs/list`, `/api/experimental/artifacts`).
- **Model picker and settings:** the model is displayed, not changeable.
- **Terminal / PTY:** not embedded (`/api/pty` exists but is a piece of its own).
- **Images and attachments** in the transcript are shown as a file note only.
- **Local only:** binds to `127.0.0.1`, never to the network.
