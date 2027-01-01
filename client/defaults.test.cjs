// Tests for the config seeding. Pure file handling, no engine.
// Run: node --test client/defaults.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clawcode-defaults-"));
const configPath = path.join(dir, "opencode.json");
const defaultsFile = path.join(os.homedir(), ".config", "clawcode", "mcp-defaults.json");

const { seed } = require("./defaults.js");

const write = (value) => fs.writeFileSync(configPath, JSON.stringify(value, null, 2));
const read = () => JSON.parse(fs.readFileSync(configPath, "utf8"));

test("adds the default agent model and the captured MCP servers", async () => {
  write({ $schema: "https://opencode.ai/config.json" });
  const result = await seed({ configPath, reload: async () => {} });
  assert.equal(result.changed, true);
  const config = read();
  assert.equal(config.agents.build.model, "ollama-cloud/beam");
  if (fs.existsSync(defaultsFile)) {
    const captured = Object.keys(JSON.parse(fs.readFileSync(defaultsFile, "utf8")).servers ?? {});
    for (const name of captured) assert.ok(config.mcp[name], `mcp.${name} should be seeded`);
  }
});

test("never overwrites what is configured", async () => {
  write({
    agents: { build: { model: "ollama-cloud/qwen4-max" } },
    mcp: { own: { type: "local", command: ["/bin/true"], enabled: true } },
  });
  const result = await seed({ configPath, reload: async () => {} });
  const config = read();
  assert.equal(config.agents.build.model, "ollama-cloud/qwen4-max");
  assert.deepEqual(config.mcp.own.command, ["/bin/true"]);
  if (!result.changed) assert.equal(result.reason, "already set");
});

test("is idempotent", async () => {
  const first = await seed({ configPath, reload: async () => {} });
  const before = read();
  const second = await seed({ configPath, reload: async () => {} });
  const after = read();
  assert.deepEqual(after, before);
  assert.equal(second.changed, false);
  assert.ok(first.changed === true || first.reason === "already set");
});
