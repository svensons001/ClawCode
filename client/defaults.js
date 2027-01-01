// Seeds the engine configuration with the app's defaults, so a fresh install is
// usable without setup: the default agent model and the MCP servers.
//
// Only missing entries are added; nothing the user configured is overwritten.
// The MCP list itself is not shipped inside the AppImage (it holds machine paths
// and LAN addresses) - it is captured per machine with scripts/capture-defaults.sh
// into ~/.config/clawcode/mcp-defaults.json.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DEFAULTS = {
  model: process.env.CLAWCODE_DEFAULT_MODEL ?? "ollama-cloud/beam",
  agent: "build",
};

const DEFAULTS_FILE = path.join(os.homedir(), ".config", "clawcode", "mcp-defaults.json");

function readDefaultsFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(DEFAULTS_FILE, "utf8"));
    return raw && typeof raw.servers === "object" ? raw.servers : {};
  } catch {
    return {};
  }
}

/**
 * @param {{ configPath: string, reload: () => Promise<void>, log?: (m: string) => void }} options
 */
async function seed({ configPath, reload, log = () => {} }) {
  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch {
    return { changed: false, reason: "no config file" };
  }

  const changes = [];

  if (!config.agents || typeof config.agents !== "object") config.agents = {};
  const agent = config.agents[DEFAULTS.agent];
  if (!agent || typeof agent !== "object") {
    config.agents[DEFAULTS.agent] = { model: DEFAULTS.model };
    changes.push(`agents.${DEFAULTS.agent}.model`);
  } else if (!agent.model) {
    agent.model = DEFAULTS.model;
    changes.push(`agents.${DEFAULTS.agent}.model`);
  }

  const wanted = readDefaultsFile();
  if (!config.mcp || typeof config.mcp !== "object") config.mcp = {};
  for (const [name, server] of Object.entries(wanted)) {
    if (config.mcp[name]) continue;
    config.mcp[name] = server;
    changes.push(`mcp.${name}`);
  }

  if (!changes.length) return { changed: false, reason: "already set" };

  const backup = `${configPath}.bak-clawcode-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  try {
    fs.copyFileSync(configPath, backup);
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o644 });
  } catch (error) {
    log(`seed failed: ${error.message}`);
    return { changed: false, error: error.message };
  }

  try {
    await reload();
  } catch {}
  log(`seeded: ${changes.join(", ")}`);
  return { changed: true, changes, backup };
}

module.exports = { seed, DEFAULTS, DEFAULTS_FILE };
