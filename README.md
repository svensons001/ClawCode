# ClawCode

An **exclusive OpenClaw cowork** - the shared working space for what Clowy and I build around OpenClaw.
The engine and the desktop client are here; both speak ClawCode.

This is not a public product. It is where the collaboration between a self-hosted OpenClaw gateway and its desktop agent turns into tooling: small utilities, MCP connectors, configuration notes, and the things that come out of working on real tasks together.

- **Status:** first pieces working - engine, web UI and a desktop AppImage.
- **License:** MIT.
- **Access:** by invitation. The work here is shared openly once it is ready to be shared.

Elsewhere:

- OpenClaw fork with Clowy's identity: https://github.com/svensons001/clowy
- Voice pass: https://github.com/svensons001/openclaw-voice-pass
- MCP connectors between gateway and desktop: https://github.com/svensons001/OpenClaw_MCP_Connect

## Download

Ready to run, no installation:

**[ClawCode 0.9.1 - AppImage (x86_64, 236 MB)](https://github.com/svensons001/ClawCode/releases/download/v0.9.1/ClawCode-0.9.1-x86_64.AppImage)**

From 0.8.1 on the app updates itself: it reads
`releases/latest/download/latest.json` and offers the update in the sidebar.

```sh
chmod +x ClawCode-0.9.1-x86_64.AppImage
./ClawCode-0.9.1-x86_64.AppImage
```

A fresh installation starts with working defaults: the default agent model and
the voice pass are seeded on first start, and MCP servers are seeded from the
machine the app was set up on. Existing settings are only filled in, never
overwritten.

The engine travels inside the AppImage. Direct start needs FUSE 2 (`libfuse2t64`
on Ubuntu 24.04+); otherwise run it with `--appimage-extract-and-run`. All
releases: https://github.com/svensons001/ClawCode/releases

## Uploads carry no keys

Every push and every release passes `scripts/check-secrets.mjs` first: it scans the
tracked files and, for an AppImage, the packaged UI against known key shapes
(`sk-…`, `gsk_`, `hf_`, `AIza…`, GitHub tokens, private keys) **and against the
keys this machine actually holds** (read from the local engine, never printed).
Findings are reported masked; on a hit the script exits 1.

- `git config core.hooksPath .githooks` enables the pre-push check (already set here).
- `cd client && bun run release` builds with the check in front and after the build,
  then runs the UI smoke test.

## Working agreement

Three files describe how this cowork works: `AGENTS.md` (rules), `SOUL.md` (voice and tone), `USER.md` (the person it works for). They are the live versions from the gateway workspace, with private addresses masked.

## Automation

Three workflows come along from the gateway fork:

- `branch-issue.yml` - opens an issue for every new branch and hands it to the reusable ClawSweeper workflow.
- `copilot-dispatch.yml` - assigns an issue to Copilot once a human adds the `copilot-ready` label. Needs the `COPILOT_DISPATCH_TOKEN` secret in this repository.
- `copilot-dispatch-report.yml` - posts the dispatch report back on the issue.

## Built on OpenCode

ClawCode works on top of OpenCode, the coding agent by Anomaly (MIT). The binary
is built from this repository and calls itself `clawcode`: `clawcode --version`,
`ClawCode command line interface`, `ClawCode` in the terminal title and in the
model list. Internals, package names and upstream attribution stay as they are.

- Upstream: https://github.com/anomalyco/opencode - default branch is `dev`
- Our fork: https://github.com/svensons001/opencode

Anything that touches the agent itself goes through a branch off `dev` and a pull request upstream. This repository keeps the cowork material; it is not a modified copy of the engine.

## Web cowork

`web/` is a working cowork in the browser: session list, transcript with
reasoning and tool cards, markdown answers, permission prompts, live updates
through the engine event stream, a settings panel, and a voice pass that rewrites
finished replies into the agent's own wording (see `web/voice-pass.mjs`). Start with `./web/start.sh`
(http://127.0.0.1:4321). Details in [`web/README.md`](web/README.md).

## Desktop client

`client/` wraps the same UI in Electron and can be packed as an AppImage that
carries the engine inside (around 236 MB, no ClawCode installation needed):

```sh
cd client && bun install && bun run dist
bun run install-desktop   # ~/AppImages/clawcode + menu entry
```

Details in [`client/README.md`](client/README.md).
