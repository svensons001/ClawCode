// Agent settings live in the engine config as `agents.<id>`. The settings panel
// edits that file directly, so the shape handling lives here as pure functions:
// what the panel shows, and what the file gets back, cannot drift apart that way.

/**
 * Agents the engine starts for small internal jobs. One model covers all of them -
 * the same idea as a separate cheap model for titles, summaries and compaction.
 */
export const UTILITY_AGENTS = ["title", "summary", "compaction"];

/** Values the engine assumes when the key is absent; the panel does not write them back. */
const IMPLICIT = { mode: "primary", hidden: false, disabled: false };

export const MODES = ["primary", "subagent", "all"];
export const EFFECTS = ["allow", "ask", "deny"];

function rule(value) {
  const effect = EFFECTS.includes(value?.effect) ? value.effect : "ask";
  return {
    action: typeof value?.action === "string" ? value.action : "*",
    resource: typeof value?.resource === "string" ? value.resource : "*",
    effect,
  };
}

/** What the panel shows for one agent: strings for inputs, flags for checkboxes. */
export function readAgent(config, id) {
  const agent = config?.agents?.[id];
  const source = agent && typeof agent === "object" ? agent : {};
  return {
    model: typeof source.model === "string" ? source.model : "",
    mode: MODES.includes(source.mode) ? source.mode : "",
    steps: Number.isInteger(source.steps) ? String(source.steps) : "",
    hidden: Boolean(source.hidden),
    disabled: Boolean(source.disabled),
    description: typeof source.description === "string" ? source.description : "",
    system: typeof source.system === "string" ? source.system : "",
    permissions: Array.isArray(source.permissions) ? source.permissions.map(rule) : [],
  };
}

function ensureAgents(config) {
  if (!config.agents || typeof config.agents !== "object" || Array.isArray(config.agents)) config.agents = {};
  return config.agents;
}

function dropEmpty(agent) {
  const keep = {};
  for (const [key, value] of Object.entries(agent)) {
    if (value === undefined) continue;
    if (typeof value === "string" && !value.trim()) continue;
    if (Array.isArray(value) && !value.length) continue;
    keep[key] = value;
  }
  return keep;
}

/**
 * Writes the panel's values into the config and returns it. Keys that match the
 * engine's implicit default are removed instead of written, so the file stays as
 * small as a hand-written one, and unrelated agent keys are left untouched.
 */
export function writeAgent(config, id, values) {
  const agents = ensureAgents(config);
  const current = { ...(agents[id] ?? {}) };

  const model = String(values.model ?? "").trim();
  if (model) current.model = model;
  else delete current.model;

  const mode = String(values.mode ?? "").trim();
  if (mode && mode !== IMPLICIT.mode) current.mode = mode;
  else delete current.mode;

  const steps = String(values.steps ?? "").trim();
  if (/^\d+$/u.test(steps) && Number(steps) > 0) current.steps = Number(steps);
  else delete current.steps;

  if (values.hidden) current.hidden = true;
  else delete current.hidden;

  if (values.disabled) current.disabled = true;
  else delete current.disabled;

  const description = String(values.description ?? "").trim();
  if (description) current.description = description;
  else delete current.description;

  const system = String(values.system ?? "").trim();
  if (system) current.system = system;
  else delete current.system;

  const permissions = (values.permissions ?? [])
    .map(rule)
    .filter((r) => r.action.trim() && r.resource.trim());
  if (permissions.length) current.permissions = permissions;
  else delete current.permissions;

  const cleaned = dropEmpty(current);
  if (Object.keys(cleaned).length) agents[id] = cleaned;
  else delete agents[id];
  if (!Object.keys(agents).length) delete config.agents;
  return config;
}

/** The model used for internal jobs, taken from the first utility agent that has one. */
export function utilityModel(config) {
  for (const id of UTILITY_AGENTS) {
    const model = config?.agents?.[id]?.model;
    if (typeof model === "string" && model) return model;
  }
  return "";
}

/** Points every utility agent at one model, or clears them when the model is empty. */
export function setUtilityModel(config, model) {
  const value = String(model ?? "").trim();
  for (const id of UTILITY_AGENTS) {
    if (value) {
      const agents = ensureAgents(config);
      const current = { ...(agents[id] ?? {}) };
      current.model = value;
      agents[id] = dropEmpty(current);
      continue;
    }
    const agent = config?.agents?.[id];
    if (!agent || typeof agent !== "object") continue;
    delete agent.model;
    const cleaned = dropEmpty(agent);
    if (Object.keys(cleaned).length) config.agents[id] = cleaned;
    else delete config.agents[id];
  }
  if (config?.agents && !Object.keys(config.agents).length) delete config.agents;
  return config;
}

/** Rules the panel writes for a new permission row. */
export function newRule() {
  return { action: "tool.use", resource: "*", effect: "ask" };
}
