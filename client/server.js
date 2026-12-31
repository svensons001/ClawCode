// Kleiner lokaler Server im Client: liefert die Oberfläche aus und proxyt
// /rpc/* auf die ClawCode-Engine (Basic-Auth bleibt hier, nicht im Fenster).

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

function startServer({ webDir, upstream, password, meta }) {
  const auth = "Basic " + Buffer.from(`opencode:${password}`).toString("base64");

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");

      if (url.pathname === "/api/status") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(meta()));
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
