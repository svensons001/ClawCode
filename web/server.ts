#!/usr/bin/env bun
/**
 * ClawCode Webfrontend
 *
 * Winziger Server: liefert die statische Oberflaeche aus ./web und einen
 * JSON-Endpunkt /api/status mit dem Stand des Repos und des Systems.
 * Keine Abhaengigkeiten ausser Bun.
 *
 * Start:  bun run web/server.ts [--port 4321]
 */

import { $ } from "bun";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const web = join(import.meta.dir);

const argPort = process.argv.find((a) => a.startsWith("--port="))?.split("=")[1];
const portArg = process.argv.indexOf("--port");
const port = Number(argPort ?? (portArg > -1 ? process.argv[portArg + 1] : 4321)) || 4321;

const startedAt = Date.now();

async function git(args: string[]) {
  const res = await $`git -C ${root} ${args}`.quiet().nothrow();
  return res.exitCode === 0 ? res.stdout.toString().trim() : "";
}

async function status() {
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])) || "?";
  const raw = await git(["log", "-1", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%cI"]);
  const [sha, short, subject, author, date] = raw.split("\x1f");

  // letzter Merge, der aus dem opencode-Fork kam
  const merges = await git(["log", "--grep=Merge branch 'dev' of https://github.com/svensons001/opencode", "-1", "--format=%H%x1f%s%x1f%cI"]);
  const [msha, msubject, mdate] = merges.split("\x1f");

  const os = await $`sh -c '. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME"'`.quiet().nothrow();
  const kernel = await $`uname -r`.quiet().nothrow();
  const host = await $`hostname`.quiet().nothrow();
  const disk = await $`df -h ${root}`.quiet().nothrow();
  const diskLine = disk.stdout.toString().split("\n")[1] ?? "";
  const diskParts = diskLine.split(/\s+/);
  const diskText = diskParts.length > 3 ? `${diskParts[2]} belegt, ${diskParts[3]} frei (${diskParts[4]})` : "–";

  const upMin = Math.round((Date.now() - startedAt) / 60000);

  return {
    generatedAt: new Date().toISOString(),
    branch,
    commit: { sha, short, subject, author, date },
    sync: { found: Boolean(mdate), sha: msha, subject: msubject, date: mdate },
    system: {
      host: host.stdout.toString().trim(),
      os: os.stdout.toString().trim() || "unbekannt",
      kernel: kernel.stdout.toString().trim(),
      bun: `Bun ${Bun.version}`,
      disk: diskText,
      uptime: upMin < 1 ? "gerade gestartet" : `${upMin} min`,
    },
  };
}

const server = Bun.serve({
  port,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/api/status") {
      return Response.json(await status(), { headers: { "cache-control": "no-store" } });
    }

    const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const file = join(web, rel);
    if (!file.startsWith(web) || !existsSync(file)) {
      return new Response("not found", { status: 404 });
    }
    return new Response(Bun.file(file));
  },
});

console.log(`ClawCode Webfrontend: http://127.0.0.1:${server.port}`);
console.log(`Repo: ${root}`);
