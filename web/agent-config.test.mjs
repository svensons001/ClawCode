// Tests for the agent settings shape in the config file.
// Run: node --test web/agent-config.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

import { readAgent, writeAgent, utilityModel, setUtilityModel, UTILITY_AGENTS, newRule } from "./agent-config.mjs";

const empty = () => ({});

test("readAgent gives empty values for an agent that is not in the file", () => {
  const agent = readAgent(empty(), "build");
  assert.deepEqual(agent, {
    model: "",
    mode: "",
    steps: "",
    hidden: false,
    disabled: false,
    description: "",
    system: "",
    permissions: [],
  });
});

test("round trip keeps what the panel shows", () => {
  const config = {
    agents: {
      build: {
        model: "ollama-cloud/beam",
        mode: "all",
        steps: 12,
        hidden: true,
        disabled: true,
        description: "Writes code",
        system: "Be brief.",
        permissions: [{ action: "tool.use", resource: "shell:git *", effect: "deny" }],
      },
    },
  };
  const shown = readAgent(config, "build");
  assert.equal(shown.model, "ollama-cloud/beam");
  assert.equal(shown.mode, "all");
  assert.equal(shown.steps, "12");
  assert.equal(shown.hidden, true);
  assert.equal(shown.disabled, true);
  assert.equal(shown.description, "Writes code");
  assert.equal(shown.system, "Be brief.");
  assert.deepEqual(shown.permissions, [{ action: "tool.use", resource: "shell:git *", effect: "deny" }]);

  const again = writeAgent(empty(), "build", shown);
  assert.deepEqual(again.agents.build, config.agents.build);
});

test("implicit defaults are not written back", () => {
  const config = writeAgent(empty(), "build", {
    model: "",
    mode: "primary",
    steps: "",
    hidden: false,
    disabled: false,
    description: "  ",
    system: "",
    permissions: [],
  });
  assert.equal(config.agents, undefined);
});

test("only the changed keys are touched", () => {
  const config = { agents: { plan: { model: "a/b" } } };
  writeAgent(config, "build", { model: "c/d" });
  assert.deepEqual(config.agents.plan, { model: "a/b" });
  assert.deepEqual(config.agents.build, { model: "c/d" });
});

test("a cleared field disappears from the file", () => {
  const config = { agents: { build: { model: "a/b", description: "old" } } };
  writeAgent(config, "build", { model: "a/b", description: "" });
  assert.deepEqual(config.agents.build, { model: "a/b" });
});

test("permission rows without action or resource are dropped", () => {
  const config = writeAgent(empty(), "build", {
    permissions: [
      { action: "tool.use", resource: "shell:*", effect: "allow" },
      { action: " ", resource: "*", effect: "allow" },
    ],
  });
  assert.deepEqual(config.agents.build.permissions, [{ action: "tool.use", resource: "shell:*", effect: "allow" }]);
});

test("an unknown effect falls back to ask", () => {
  const config = { agents: { build: { permissions: [{ action: "tool.use", resource: "*", effect: "maybe" }] } } };
  assert.equal(readAgent(config, "build").permissions[0].effect, "ask");
});

test("the utility model covers title, summary and compaction", () => {
  const config = setUtilityModel(empty(), "ollama/mini");
  assert.equal(utilityModel(config), "ollama/mini");
  for (const id of UTILITY_AGENTS) assert.deepEqual(config.agents[id], { model: "ollama/mini" });
});

test("the utility model keeps other agent settings and can be cleared", () => {
  const config = { agents: { title: { model: "x/y", steps: 3 }, build: { model: "a/b" } } };
  setUtilityModel(config, "");
  assert.equal(utilityModel(config), "");
  assert.deepEqual(config.agents.title, { steps: 3 });
  assert.deepEqual(config.agents.build, { model: "a/b" });
});

test("newRule is a complete rule", () => {
  assert.deepEqual(Object.keys(newRule()).sort(), ["action", "effect", "resource"]);
});
