#!/usr/bin/env bun
/**
 * ClawCode Cowork – web frontend server
 *
 * Two jobs:
 *  1. serve the static UI from ./web
 *  2. act as a proxy to ClawCode: /rpc/*  ->  <CLAWCODE_SERVER>/api/*
 *     The browser only talks to this server (same origin), the basic auth
 *     for the backend stays here.
 *
 * Start:
 *   OPENCODE_PASSWORD=<server password> bun run web/server.ts
 *   optional: CLAWCODE_SERVER=http://127.0.0.1:4399  (default)
 *             --port 4321
 */

import { $ } from "bun";
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { enabled, loadSettings, rewriteMessages, saveSettings, state as voiceState } from "./voice-pass.mjs";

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
    home: process.env.HOME ?? "",
    hasUpstreamAuth: Boolean(password),
  };
}

// Stored provider keys never leave the server process: the settings panel only
// needs to know that a key exists, not its value.
function redactCredentials(json: any) {
  const list = Array.isArray(json?.data) ? json.data : null;
  if (!list) return json;
  for (const item of list) {
    if (item && item.value && typeof item.value === "object") {
      item.value = { type: item.value.type ?? "value", redacted: true };
    }
  }
  return json;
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

    if (req.method === "GET" && /^\/session\/[^/]+\/message$/.test(path)) {
      const directory = url.searchParams.get("directory");
      const sessionID = path.split("/")[2];
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        return Response.json(await applyVoice(json, directory, sessionID), { status: res.status });
      } catch {
        return new Response(text, { status: res.status, headers: { "content-type": "application/json" } });
      }
    }

    if (req.method === "GET" && path.startsWith("/credential")) {
      const text = await res.text();
      try {
        return Response.json(redactCredentials(JSON.parse(text)), { status: res.status });
      } catch {
        return new Response(text, { status: res.status, headers: { "content-type": "application/json" } });
      }
    }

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

// Die Config-Datei der Engine lesen und schreiben. Die Engine-API kann MCP-Server
// nur zur Laufzeit setzen (weg nach einem Reload), deshalb geht das hier direkt
// in die Datei, die die Engine benutzt.
async function configDocumentPath(): Promise<string | null> {
  try {
    const res = await fetch(upstream + "/api/config", { headers: { authorization: authHeader } });
    if (!res.ok) return null;
    const docs = (await res.json()) as Array<{ type?: string; path?: string }>;
    return docs.find((d) => d.type === "document")?.path ?? null;
  } catch {
    return null;
  }
}

async function readConfigFile() {
  const path = await configDocumentPath();
  if (!path) return Response.json({ error: "config document not found" }, { status: 404 });
  if (!existsSync(path)) return Response.json({ path, text: "", exists: false });
  return Response.json({ path, text: readFileSync(path, "utf8"), exists: true });
}

async function writeConfigFile(req: Request) {
  const path = await configDocumentPath();
  if (!path) return Response.json({ error: "config document not found" }, { status: 404 });
  const body = (await req.json()) as { text?: string };
  if (typeof body.text !== "string") return Response.json({ error: "text required" }, { status: 400 });
  try {
    JSON.parse(body.text);
  } catch {
    return Response.json({ error: "not valid json" }, { status: 400 });
  }
  const backup = `${path}.bak-clawcode-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  if (existsSync(path)) copyFileSync(path, backup);
  writeFileSync(path, body.text, { mode: 0o644 });
  return Response.json({ ok: true, path, backup });
}

// Voice pass: one model call through the engine, which owns all credentials.
async function generateText(prompt: string, model: string, directory?: string | null) {
  const [providerID, ...rest] = model.split("/");
  const id = rest.join("/");
  // Model catalogs are per location. A session in /tmp knows no models, so a
  // ModelNotFound answer is retried once with the home directory.
  for (const dir of [directory, null, `${process.env.HOME ?? "/home"}`]) {
    const query = dir ? `?directory=${encodeURIComponent(dir)}` : "";
    const res = await fetch(upstream + "/api/experimental/generate/text" + query, {
      method: "POST",
      headers: { authorization: authHeader, "content-type": "application/json" },
      body: JSON.stringify({ prompt, model: { providerID, id } }),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: { text?: string } };
      return json?.data?.text ?? "";
    }
    if (res.status !== 404) throw new Error(`generate ${res.status}`);
  }
  throw new Error("generate 404");
}

async function sessionDirectory(sessionID: string): Promise<string | null> {
  try {
    const res = await fetch(`${upstream}/api/session/${sessionID}`, { headers: { authorization: authHeader } });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { location?: { directory?: string } } };
    return json?.data?.location?.directory ?? null;
  } catch {
    return null;
  }
}

async function applyVoice(json: any, directory?: string | null, sessionID?: string) {
  const settings = loadSettings();
  if (!enabled(settings)) return json;
  const dir = directory ?? (sessionID ? await sessionDirectory(sessionID) : null);
  directory = dir;
  const messages = json?.data;
  if (!Array.isArray(messages)) return json;
  try {
    await rewriteMessages(messages, {
      settings,
      generate: (prompt: string) => generateText(prompt, settings.model, directory),
    });
  } catch {}
  return json;
}

// The engine's terminal is a WebSocket with basic auth; the browser cannot set
// that header, so the server opens the upstream socket and pipes both ways.
const upstreamWs = upstream.replace(/^http/, "ws");

const server = Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  websocket: {
    open(ws) {
      // Keystrokes can arrive before the upstream socket is open; keep them.
      const data = ws.data as { ptyID: string; directory?: string; upstream?: WebSocket; queue?: unknown[]; open?: boolean };
      data.queue = [];
      const query = data.directory ? `?location%5Bdirectory%5D=${encodeURIComponent(data.directory)}` : "";
      const up = new WebSocket(`${upstreamWs}/api/pty/${data.ptyID}/connect${query}`, {
        headers: { authorization: authHeader },
      } as unknown as string[]);
      data.upstream = up;
      up.onopen = () => {
        data.open = true;
        for (const item of data.queue ?? []) {
          try {
            up.send(item as string);
          } catch {}
        }
        data.queue = [];
      };
      up.onmessage = (event) => {
        try {
          ws.send(event.data as string);
        } catch {}
      };
      up.onclose = () => {
        try {
          ws.close();
        } catch {}
      };
      up.onerror = () => {};
    },
    message(ws, message) {
      const data = ws.data as { upstream?: WebSocket; queue?: unknown[]; open?: boolean };
      if (data.open && data.upstream) {
        try {
          data.upstream.send(message as string);
        } catch {}
      } else {
        data.queue?.push(message);
      }
    },
    close(ws) {
      const data = ws.data as { upstream?: WebSocket };
      try {
        data.upstream?.close();
      } catch {}
    },
  },
  async fetch(req, srv) {
    const url = new URL(req.url);

    if (url.pathname === "/api/status") {
      return Response.json(await status(), { headers: { "cache-control": "no-store" } });
    }

    const ptyMatch = url.pathname.match(/^\/pty-ws\/([^/]+)$/);
    if (ptyMatch) {
      const ok = srv.upgrade(req, {
        data: { ptyID: decodeURIComponent(ptyMatch[1]), directory: url.searchParams.get("directory") ?? undefined },
      });
      return ok ? undefined : new Response("upgrade failed", { status: 400 });
    }

    if (url.pathname === "/api/voice/state") {
      return Response.json(voiceState(), { headers: { "cache-control": "no-store" } });
    }

    if (url.pathname === "/api/voice") {
      if (req.method === "POST") {
        const patch = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        return Response.json(saveSettings(patch), { headers: { "cache-control": "no-store" } });
      }
      return Response.json(loadSettings(), { headers: { "cache-control": "no-store" } });
    }

    if (url.pathname === "/api/config-file") {
      return req.method === "POST" ? await writeConfigFile(req) : await readConfigFile();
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
console.log(`Backend:          ${upstream}${password ? " (with auth)" : " (no password – backend will answer 401)"}`);
