// Captures this machine's MCP servers into ~/.config/clawcode/mcp-defaults.json,
// which the client uses to seed a fresh installation. Deliberately not shipped
// inside the AppImage: it holds local paths and LAN addresses.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ENGINE = process.env.CLAWCODE_SERVER ?? "http://127.0.0.1:4399";
const passwordFile = path.join(os.homedir(), ".config", "clawcode", "server-password");
// The ClawCode password file wins: the shell may carry OPENCODE_PASSWORD for a
// different engine (the app sets one for its own).
const password = fs.existsSync(passwordFile)
  ? fs.readFileSync(passwordFile, "utf8").trim()
  : process.env.OPENCODE_PASSWORD ?? "";
const auth = "Basic " + Buffer.from(`opencode:${password}`).toString("base64");

(async () => {
  const res = await fetch(`${ENGINE}/api/config`, { headers: { authorization: auth } });
  if (!res.ok) {
    console.error(`Engine antwortet ${res.status} - laeuft sie?`);
    process.exit(1);
  }
  const docs = await res.json();
  const configPath = (docs.find((d) => d && d.type === "document") || {}).path;
  if (!configPath) {
    console.error("keine Config-Datei gefunden");
    process.exit(1);
  }

  // Read the file itself, not the normalised API view: the file keeps the shape
  // the engine expects back (mcp.<name> with "enabled").
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const servers = config.mcp && typeof config.mcp === "object" ? { ...config.mcp } : {};
  delete servers.servers;

  const target = path.join(os.homedir(), ".config", "clawcode", "mcp-defaults.json");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify({ source: configPath, servers }, null, 2) + "\n", { mode: 0o644 });

  const names = Object.keys(servers);
  console.log(`erfasst: ${names.length} MCP-Server (${names.join(", ")}) -> ${target}`);
})().catch((error) => {
  console.error("Fehler:", error.message);
  process.exit(1);
});
