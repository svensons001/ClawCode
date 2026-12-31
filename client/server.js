// Small local server in the client: serves the UI and proxies
// /rpc/* to the ClawCode engine (basic auth stays here, not in the window).

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const os = require("node:os");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

// Stored provider keys never leave the main process: the UI only needs to know
// that a key exists, not its value.
function redactCredentials(json) {
  const list = json && Array.isArray(json.data) ? json.data : null;
  if (!list) return json;
  for (const item of list) {
    if (item && item.value && typeof item.value === "object") {
      item.value = { type: item.value.type || "value", redacted: true };
    }
  }
  return json;
}

function startServer({ webDir, upstream, password, meta }) {
  const auth = "Basic " + Buffer.from(`opencode:${password}`).toString("base64");
  const voiceModulePath = path.join(webDir, "voice-pass.mjs");
  let voicePromise = null;
  const voice = () => {
    if (!voicePromise) voicePromise = import(pathToFileURL(voiceModulePath).href);
    return voicePromise;
  };

  async function generateText(prompt, model, directory) {
    const [providerID, ...rest] = String(model).split("/");
    // Model catalogs are per location; a session in /tmp knows no models, so a
    // ModelNotFound answer is retried once with the home directory.
    for (const dir of [directory, null, os.homedir()]) {
      const query = dir ? `?directory=${encodeURIComponent(dir)}` : "";
      const res = await fetch(`${upstream}/api/experimental/generate/text${query}`, {
        method: "POST",
        headers: { authorization: auth, "content-type": "application/json" },
        body: JSON.stringify({ prompt, model: { providerID, id: rest.join("/") } }),
      });
      if (res.ok) {
        const json = await res.json();
        return (json && json.data && json.data.text) || "";
      }
      if (res.status !== 404) throw new Error(`generate ${res.status}`);
    }
    throw new Error("generate 404");
  }

  async function sessionDirectory(sessionID) {
    try {
      const res = await fetch(`${upstream}/api/session/${sessionID}`, { headers: { authorization: auth } });
      if (!res.ok) return null;
      const json = await res.json();
      return (json && json.data && json.data.location && json.data.location.directory) || null;
    } catch {
      return null;
    }
  }

  async function applyVoice(json, directory, sessionID) {
    const mod = await voice();
    const settings = mod.loadSettings();
    if (!mod.enabled(settings)) return json;
    const messages = json && json.data;
    if (!Array.isArray(messages)) return json;
    const dir = directory || (sessionID ? await sessionDirectory(sessionID) : null);
    try {
      await mod.rewriteMessages(messages, {
        settings,
        generate: (prompt) => generateText(prompt, settings.model, dir),
      });
    } catch {}
    return json;
  }

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");

      if (url.pathname === "/api/status") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(meta()));
        return;
      }

      if (url.pathname === "/api/voice/state") {
        const mod = await voice();
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(mod.state()));
        return;
      }

      if (url.pathname === "/api/voice") {
        const mod = await voice();
        if (req.method === "POST") {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          let patch = {};
          try {
            patch = JSON.parse(Buffer.concat(chunks).toString("utf8")) || {};
          } catch {}
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(mod.saveSettings(patch)));
          return;
        }
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(mod.loadSettings()));
        return;
      }

      if (url.pathname === "/api/config-file") {
        // The engine API only changes MCP servers at runtime, so the settings UI
        // edits the config file the engine actually uses.
        let configPath = null;
        try {
          const info = await fetch(`${upstream}/api/config`, { headers: { authorization: auth } });
          if (info.ok) {
            const docs = await info.json();
            configPath = (docs.find((d) => d && d.type === "document") || {}).path || null;
          }
        } catch {}

        if (!configPath) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "config document not found" }));
          return;
        }

        if (req.method === "POST") {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          let body;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            body = null;
          }
          if (!body || typeof body.text !== "string") {
            res.writeHead(400, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "text required" }));
            return;
          }
          try {
            JSON.parse(body.text);
          } catch {
            res.writeHead(400, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "not valid json" }));
            return;
          }
          const backup = `${configPath}.bak-clawcode-${new Date().toISOString().replace(/[:.]/g, "-")}`;
          try {
            if (fs.existsSync(configPath)) fs.copyFileSync(configPath, backup);
            fs.writeFileSync(configPath, body.text, { mode: 0o644 });
          } catch (err) {
            res.writeHead(500, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: String(err) }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true, path: configPath, backup }));
          return;
        }

        const text = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ path: configPath, text, exists: fs.existsSync(configPath) }));
        return;
      }

      if (url.pathname.startsWith("/rpc/")) {
        const target = upstream + "/api" + url.pathname.slice(4) + (url.search || "");
        const headers = { ...req.headers };
        delete headers.host;
        headers.authorization = auth;

        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);

        try {
          const upstreamRes = await fetch(target, {
            method: req.method,
            headers,
            body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
          });
          const rpcPath = url.pathname.slice(4);
          if (req.method === "GET" && /^\/session\/[^/]+\/message$/.test(rpcPath)) {
            const text = await upstreamRes.text();
            try {
              const json = await applyVoice(JSON.parse(text), url.searchParams.get("directory"), rpcPath.split("/")[2]);
              res.writeHead(upstreamRes.status, { "content-type": "application/json", "cache-control": "no-store" });
              res.end(JSON.stringify(json));
            } catch {
              res.writeHead(upstreamRes.status, { "content-type": "application/json" });
              res.end(text);
            }
            return;
          }

          if (req.method === "GET" && rpcPath.startsWith("/credential")) {
            const text = await upstreamRes.text();
            try {
              res.writeHead(upstreamRes.status, { "content-type": "application/json", "cache-control": "no-store" });
              res.end(JSON.stringify(redactCredentials(JSON.parse(text))));
            } catch {
              res.writeHead(upstreamRes.status, { "content-type": "application/json" });
              res.end(text);
            }
            return;
          }

          const out = {};
          upstreamRes.headers.forEach((v, k) => {
            if (!["content-encoding", "content-length"].includes(k)) out[k] = v;
          });
          res.writeHead(upstreamRes.status, out);
          if (upstreamRes.body) {
            const reader = upstreamRes.body.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              res.write(Buffer.from(value));
            }
          }
          res.end();
        } catch (err) {
          res.writeHead(502, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "upstream_unreachable", detail: String(err) }));
        }
        return;
      }

      const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
      const file = path.join(webDir, rel);
      if (!file.startsWith(webDir) || !fs.existsSync(file)) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      res.writeHead(200, {
        "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      fs.createReadStream(file).pipe(res);
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

module.exports = { startServer };
