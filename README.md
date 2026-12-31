# ClawCode

**coming soon** - the first pieces are being prepared.

An **exclusive OpenClaw cowork** - the shared working space for what Clowy and I build around OpenClaw.

This is not a public product. It is where the collaboration between a self-hosted OpenClaw gateway and its desktop agent turns into tooling: small utilities, MCP connectors, configuration notes, and the things that come out of working on real tasks together.

- **Status:** just opened. The first pieces are being prepared; nothing is published yet.
- **License:** MIT.
- **Access:** by invitation. The work here is shared openly once it is ready to be shared.

Elsewhere:

- OpenClaw fork with Clowy's identity: https://github.com/svensons001/clowy
- Voice pass: https://github.com/svensons001/openclaw-voice-pass
- MCP connectors between gateway and desktop: https://github.com/svensons001/OpenClaw_MCP_Connect

## Working agreement

Three files describe how this cowork works: `AGENTS.md` (rules), `SOUL.md` (voice and tone), `USER.md` (the person it works for). They are the live versions from the gateway workspace, with private addresses masked.

## Automation

Three workflows come along from the gateway fork:

- `branch-issue.yml` - opens an issue for every new branch and hands it to the reusable ClawSweeper workflow.
- `copilot-dispatch.yml` - assigns an issue to Copilot once a human adds the `copilot-ready` label. Needs the `COPILOT_DISPATCH_TOKEN` secret in this repository.
- `copilot-dispatch-report.yml` - posts the dispatch report back on the issue.

## Built on OpenCode

ClawCode works on top of OpenCode, the coding agent by Anomaly (MIT).

- Upstream: https://github.com/anomalyco/opencode - default branch is `dev`
- Our fork: https://github.com/svensons001/opencode

Anything that touches the agent itself goes through a branch off `dev` and a pull request upstream. This repository keeps the cowork material; it is not a modified copy of the engine.

## Web frontend

`web/` enthält ein leichtes, read-only Webfrontend im Clowy-Stil: Arbeitsstand,
letzter Sync aus opencode, Arbeitsvereinbarung und die Repositories auf einer
Seite. Start mit `bun run web/server.ts` (Standard: http://127.0.0.1:4321).
Details in [`web/README.md`](web/README.md).
