#!/usr/bin/env bun
/**
 * ClawCode Cowork – Webfrontend
 *
 * Zwei Aufgaben:
 *  1. Statische Oberflaeche aus ./web ausliefern
 *  2. Als Proxy zu ClawCode dienen: /rpc/*  ->  <CLAWCODE_SERVER>/api/*
 *     Der Browser spricht also nur mit diesem Server (gleiche Herkunft),
 *     die Basic-Auth zum Backend bleibt hier.
 *
 * Start:
 *   OPENCODE_PASSWORD=<serverpasswort> bun run web/server.ts
 *   optional: CLAWCODE_SERVER=http://127.0.0.1:4399  (Standard)
 *             --port 4321
 */

import { $ } from "bun";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const web = import.meta.dir;

const pArg = process.argv.find((a) => a.startsWith("--port="))?.split("=")[1];
const pIdx = process.argv.indexOf("--port");
const port = Number(pArg ?? (pIdx > -1 ? process.argv[pIdx + 1] : 4321)) || 4321;

const upstream = (process.env.CLAWCODE_SERVER ?? "http://127.0.0.1:4399").replace(/\/+$/, "");
const password = process.env.OPENCODE_PASSWORD ?? "";
const authHeader = "Basic " + Buffer.from(`opencode:${password}`).toString("base64");
const startedAt = Date.now();

async function git(args: string[]) {
  const res = await $`git -C ${root} ${args}`.quiet().nothrow();
  return res.exitCode === 0 ? res.stdout.toString().trim() : "";
}

async function status() {
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])) || "?";
  const raw = await git(["log", "-1", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%cI"]);
  const [sha, short, subject, author, date] = raw.split("\x1f");
  const merges = await git([
    "log",
    "--grep=Merge branch 'dev' of https://github.com/svensons001/opencode",
    "-1",
    "--format=%H%x1f%s%x1f%cI",
  ]);
  const [msha, msubject, mdate] = merges.split("\x1f");

  const upMin = Math.round((Date.now() - startedAt) / 60000);
  return {
    generatedAt: new Date().toISOString(),
    branch,
    commit: { sha, short, subject, author, date },
    sync: { found: Boolean(mdate), sha: msha, subject: msubject, date: mdate },
    system: {
      uptime: upMin < 1 ? "gerade gestartet" : `${upMin} min`,
      bun: `Bun ${Bun.version}`,
    },
    upstream,
    hasUpstreamAuth: Boolean(password),
  };
}

async function proxy(req: Request, path: string) {
  const url = new URL(req.url);
  const target = upstream + "/api" + path + (url.search || "");
  const headers = new Headers(req.headers);
  headers.delete("host");
  headers.set("authorization", authHeader);

  const init: RequestInit = { method: req.method, headers };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.arrayBuffer();
  }

  try {
    const res = await fetch(target, init);
    const out = new Headers(res.headers);
    out.delete("content-encoding");
    out.delete("content-length");
    return new Response(res.body, { status: res.status, headers: out });
  } catch (err) {
    return Response.json(
      { error: "upstream_unreachable", detail: String(err), upstream },
      { status: 502 },
    );
  }
}

const server = Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/api/status") {
      return Response.json(await status(), { headers: { "cache-control": "no-store" } });
    }

    if (url.pathname.startsWith("/rpc/")) {
      return proxy(req, url.pathname.slice(4)); // /rpc/session -> /session
    }

    const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const file = join(web, rel);
    if (!file.startsWith(web) || !existsSync(file)) return new Response("not found", { status: 404 });
    return new Response(Bun.file(file));
  },
});

console.log(`ClawCode Cowork:  http://127.0.0.1:${server.port}`);
console.log(`Repo:             ${root}`);
console.log(`Backend:          ${upstream}${password ? " (mit Auth)" : " (ohne Passwort – Backend wird 401 liefern)"}`);
