// Settings panel: models, agents, providers and keys, MCP servers, general options.
// Everything goes through the /rpc proxy, so the engine credentials stay server-side.

import { $, api, esc, fetchModels } from "./ui.mjs";
import { MODES, EFFECTS, UTILITY_AGENTS, newRule, readAgent, setUtilityModel, utilityModel, writeAgent } from "./agent-config.mjs";

const state = {
  open: false,
  tab: "models",
  sessionID: null,
  directory: null,
  models: null,
  providers: null,
  agents: null,
  credentials: null,
  mcp: null,
  config: null,
  configPath: null,
  fileConfig: null,
  shells: null,
  modelDefault: null,
  voice: null,
  selectedModel: null,
  status: "",
};

const TABS = [
  { id: "models", label: "Models" },
  { id: "voice", label: "Voice" },
  { id: "agents", label: "Agents" },
  { id: "providers", label: "Providers & keys" },
  { id: "mcp", label: "MCP servers" },
  { id: "obsidian", label: "Obsidian" },
  { id: "permissions", label: "Permissions" },
  { id: "general", label: "General" },
];

function q() {
  return state.directory ? `?directory=${encodeURIComponent(state.directory)}` : "";
}

function note(text, kind = "") {
  state.status = text;
  const el = $("settings-status");
  if (el) {
    el.textContent = text;
    el.className = "setStatus" + (kind ? " " + kind : "");
  }
}

async function get(path) {
  const res = await api(path);
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

async function send(path, method, body) {
  const res = await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

/* ---------- loading ---------- */

async function loadBasics() {
  if (!state.models) state.models = await fetchModels(state.directory);
  if (!state.modelDefault) {
    try {
      state.modelDefault = (await get("/model/default" + q())).data ?? null;
    } catch {
      state.modelDefault = null;
    }
  }
  if (!state.providers) state.providers = (await get("/provider" + q())).data ?? [];
  if (!state.agents) state.agents = (await get("/agent" + q())).data ?? [];
  if (!state.shells) {
    // This endpoint answers with a bare array, others wrap it in { data }.
    const shells = await get("/config/shell" + q());
    state.shells = Array.isArray(shells) ? shells : shells.data ?? [];
  }
  if (!state.config) {
    const docs = await get("/config" + q());
    const doc = (Array.isArray(docs) ? docs : []).find((d) => d.type === "document");
    state.config = doc?.info ?? {};
    state.configPath = doc?.path ?? null;
  }
}

async function loadCredentials() {
  state.credentials = (await get("/credential" + q())).data ?? [];
}

async function loadMcp() {
  const list = (await get("/mcp" + q())).data ?? [];
  const servers = state.config?.mcp?.servers ?? {};
  state.mcp = Object.entries(servers).map(([name, cfg]) => {
    const live = list.find((s) => s.name === name);
    return { name, config: cfg, status: live?.status ?? { status: "unknown" } };
  });
}

// MCP changes through the experimental API are runtime only – they disappear on
// reload. So the UI edits the config file the engine uses (via the local server)
// and then reloads the location.
async function readConfigFile() {
  const res = await fetch("/api/config-file", { cache: "no-store" });
  if (!res.ok) throw new Error(`config file: ${res.status}`);
  return res.json();
}

async function writeConfigFile(text) {
  const res = await fetch("/api/config-file", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status} ${body.slice(0, 160)}`);
  }
  return res.json();
}

// The file keeps servers as mcp.<name> with "enabled"; the API reports
// mcp.servers.<name> with "disabled". Both shapes are handled here.
function serverMap(doc) {
  const mcp = doc.mcp ?? {};
  const nested = mcp.servers && typeof mcp.servers === "object";
  const map = nested ? mcp.servers : mcp;
  return { map, nested, mcp };
}

async function persistConfig(mutate) {
  const { text, path } = await readConfigFile();
  const doc = text ? JSON.parse(text) : { $schema: "https://opencode.ai/config.json" };
  if (!doc.mcp || typeof doc.mcp !== "object") doc.mcp = {};
  const { map } = serverMap(doc);
  mutate(map);
  await writeConfigFile(JSON.stringify(doc, null, 2) + "\n");
  await send("/location/reload", "POST", {});
  state.config = null;
  state.configPath = path;
}

/* ---------- shell ---------- */

function shell() {
  let overlay = $("settings");
  if (overlay) return overlay;

  overlay = document.createElement("div");
  overlay.id = "settings";
  overlay.className = "settingsBackdrop";
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="settingsPanel" role="dialog" aria-label="Settings">
      <header class="setHead">
        <h2>Settings</h2>
        <div class="setHeadRight">
          <span id="settings-status" class="setStatus"></span>
          <button id="settings-close" class="iconBtn" title="Close (Esc)">✕</button>
        </div>
      </header>
      <div class="setBody">
        <nav class="setNav" id="settings-nav"></nav>
        <section class="setContent" id="settings-content"></section>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeSettings();
  });
  $("settings-close").onclick = closeSettings;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) closeSettings();
  });
  return overlay;
}

function renderNav() {
  $("settings-nav").innerHTML = TABS.map(
    (t) => `<button data-tab="${t.id}" class="${state.tab === t.id ? "active" : ""}">${esc(t.label)}</button>`,
  ).join("");
  $("settings-nav")
    .querySelectorAll("button")
    .forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
}

async function showTab(tab) {
  state.tab = tab;
  renderNav();
  const box = $("settings-content");
  box.innerHTML = `<p class="setMuted">Loading …</p>`;
  try {
    await loadBasics();
    if (tab === "providers") await loadCredentials();
    if (tab === "mcp") await loadMcp();
    if (tab === "obsidian") await renderObsidian();
    if (tab === "permissions") await renderPermissions();
    if (tab === "general") renderGeneral();
    if (tab === "models") renderModels();
    if (tab === "voice") await renderVoice();
    if (tab === "agents") {
      await loadAgentFile();
      renderAgents();
    }
    if (tab === "providers") renderProviders();
    if (tab === "mcp") renderMcp();
  } catch (err) {
    box.innerHTML = `<p class="setError">Could not load: ${esc(err.message)}</p>`;
  }
}

export async function openSettings(session) {
  const overlay = shell();
  state.open = true;
  state.sessionID = session?.id ?? null;
  state.directory = session?.location?.directory ?? null;
  state.status = "";
  overlay.hidden = false;
  document.body.classList.add("settings-open");
  await showTab(state.tab);
}

export function closeSettings() {
  state.open = false;
  const overlay = $("settings");
  if (overlay) overlay.hidden = true;
  document.body.classList.remove("settings-open");
}

/* ---------- permissions ---------- */

async function renderPermissions() {
  const box = $("settings-content");
  let saved = [];
  try {
    saved = (await get("/permission/saved" + q())).data ?? [];
  } catch {
    saved = [];
  }
  box.innerHTML = `
    <h3>Permissions</h3>
    <p class="setMuted">Rules the engine stores when you answer a request with "Always". Revoking here makes it ask again.</p>
    <div class="permList">
      ${
        saved.length
          ? saved
              .map(
                (p) => `<div class="permSaved">
                  <div class="provMain">
                    <strong>${esc(p.action)}</strong>
                    <span class="setMuted">${esc(p.resource)}</span>
                  </div>
                  <button data-revoke="${esc(p.id)}" class="danger">Revoke</button>
                </div>`,
              )
              .join("")
          : `<p class="setMuted">No saved rules for this project.</p>`
      }
    </div>`;

  box.querySelectorAll("button[data-revoke]").forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          await send(`/permission/saved/${encodeURIComponent(b.dataset.revoke)}`, "DELETE");
          note("Rule revoked.", "ok");
          await renderPermissions();
        } catch (err) {
          note("Failed: " + err.message, "err");
        }
      }),
  );
}

/* ---------- general ---------- */

function renderGeneral() {
  const cfg = state.config ?? {};
  const shells = state.shells ?? [];
  const current = shells.find((s) => s.path === cfg.shell)?.path ?? "";
  const known = shells.filter((s) => s.acceptable);
  const exp = cfg.experimental ?? {};

  $("settings-content").innerHTML = `
    <h3>General</h3>
    <label class="setField">
      <span>Shell</span>
      <select id="set-shell">
        <option value="">default</option>
        ${known
          .map((s) => `<option value="${esc(s.path)}" ${s.path === current ? "selected" : ""}>${esc(s.path)}</option>`)
          .join("")}
      </select>
    </label>

    <h3>Experimental</h3>
    <label class="setCheck">
      <input type="checkbox" id="set-mcpapps" ${exp.mcp_apps ? "checked" : ""} />
      <span>MCP apps</span>
    </label>
    <label class="setCheck">
      <input type="checkbox" id="set-remotegui" ${exp.remote_gui_plugins ? "checked" : ""} />
      <span>Remote GUI plugins</span>
    </label>

    <div class="setActions">
      <button id="set-general-save" class="primary">Save</button>
    </div>

    <h3>Engine</h3>
    <dl class="setFacts">
      <dt>Session</dt><dd>${esc(state.sessionID ?? "–")}</dd>
      <dt>Directory</dt><dd>${esc(state.directory ?? "–")}</dd>
      <dt>Default model</dt><dd>${esc(
        state.modelDefault ? `${state.modelDefault.providerID} / ${state.modelDefault.name ?? state.modelDefault.modelID}` : "–",
      )}</dd>
    </dl>`;

  $("set-general-save").onclick = async () => {
    const patch = {
      experimental: {
        mcp_apps: $("set-mcpapps").checked,
        remote_gui_plugins: $("set-remotegui").checked,
      },
    };
    const shellValue = $("set-shell").value;
    if (shellValue) patch.shell = shellValue;
    try {
      await send("/experimental/config", "PATCH", patch);
      note("Saved.", "ok");
      state.config = null;
      await loadBasics();
    } catch (err) {
      note("Save failed: " + err.message, "err");
    }
  };
}

/* ---------- models ---------- */

function modelKey(m) {
  return `${m.providerID}/${m.modelID}`;
}

function modelGroups() {
  const groups = new Map();
  for (const m of state.models ?? []) {
    if (!groups.has(m.providerID)) groups.set(m.providerID, []);
    groups.get(m.providerID).push(m);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function renderModels() {
  const current = state.modelDefault ? modelKey(state.modelDefault) : null;
  $("settings-content").innerHTML = `
    <h3>Models</h3>
    <p class="setMuted">${(state.models ?? []).length} models from ${modelGroups().length} providers.
      ${
        current
          ? `Engine default: <strong>${esc(current)}</strong>.`
          : ""
      }</p>
    <input id="model-filter" class="setInput" placeholder="Filter models …" />
    <div id="model-list" class="modelList"></div>
    <div class="setActions">
      <button id="model-apply-session" class="primary" disabled>Use in this session</button>
      <select id="model-agent" class="setInline">
        <option value="">default for agent …</option>
        ${(state.agents ?? [])
          .filter((a) => a.mode === "primary" && !["compaction", "title", "summary"].includes(a.id))
          .map((a) => `<option value="${esc(a.id)}">${esc(a.name ?? a.id)}</option>`)
          .join("")}
      </select>
      <button id="model-apply-agent" disabled>Set default</button>
    </div>`;

  const list = $("model-list");
  const draw = (filter = "") => {
    const needle = filter.trim().toLowerCase();
    list.innerHTML = modelGroups()
      .map(([provider, models]) => {
        const rows = models.filter(
          (m) => !needle || modelKey(m).toLowerCase().includes(needle) || (m.name ?? "").toLowerCase().includes(needle),
        );
        if (!rows.length) return "";
        return `<div class="modelGroup"><div class="modelProvider">${esc(provider)}</div>${rows
          .map(
            (m) => `<button class="modelRow ${state.selectedModel === modelKey(m) ? "active" : ""}" data-key="${esc(modelKey(m))}">
              <span class="modelName">${esc(m.name ?? m.modelID)}</span>
              <span class="modelId">${esc(m.modelID)}</span>
              ${current === modelKey(m) ? `<span class="modelDefault">default</span>` : ""}
            </button>`,
          )
          .join("")}</div>`;
      })
      .join("");

    list.querySelectorAll(".modelRow").forEach((row) => {
      row.onclick = () => {
        state.selectedModel = row.dataset.key;
        list.querySelectorAll(".modelRow").forEach((r) => r.classList.toggle("active", r === row));
        $("model-apply-session").disabled = !state.sessionID;
        $("model-apply-agent").disabled = false;
      };
    });
  };
  draw();
  $("model-filter").oninput = (e) => draw(e.target.value);

  const splitKey = () => {
    const [providerID, ...rest] = state.selectedModel.split("/");
    return { providerID, id: rest.join("/") };
  };

  $("model-apply-session").onclick = async () => {
    if (!state.sessionID) return;
    const { providerID, id } = splitKey();
    try {
      await send(`/session/${state.sessionID}/model`, "POST", { model: { providerID, id } });
      note("Model set for this session.", "ok");
      document.dispatchEvent(new CustomEvent("clawcode:changed"));
    } catch (err) {
      note("Failed: " + err.message, "err");
    }
  };

  $("model-apply-agent").onclick = async () => {
    const agent = $("model-agent").value;
    if (!agent) {
      note("Pick an agent first.", "err");
      return;
    }
    try {
      await send("/experimental/config", "PATCH", { agents: { [agent]: { model: state.selectedModel } } });
      note(`Default model for ${agent} saved.`, "ok");
      state.config = null;
      await loadBasics();
      document.dispatchEvent(new CustomEvent("clawcode:changed"));
    } catch (err) {
      note("Failed: " + err.message, "err");
    }
  };
}

/* ---------- voice ---------- */

async function renderVoice() {
  if (!state.voice) {
    try {
      state.voice = await (await fetch("/api/voice", { cache: "no-store" })).json();
    } catch {
      state.voice = { mode: "off", model: "", budgetMs: 12000, maxRewriteChars: 1500, maxPerRequest: 3 };
    }
  }
  const v = state.voice;
  $("settings-content").innerHTML = `
    <h3>Voice</h3>
    <p class="setMuted">A second model rewrites a finished reply so it reads like the agent, while the
      working model keeps doing the work. Facts, numbers, paths, code, tables and links stay untouched;
      if a rewrite fails, the original reply is shown.</p>

    <label class="setField">
      <span>Mode</span>
      <select id="voice-mode">
        <option value="off" ${v.mode !== "voice" ? "selected" : ""}>off – original replies</option>
        <option value="voice" ${v.mode === "voice" ? "selected" : ""}>voice – rewrite finished replies</option>
      </select>
    </label>

    <label class="setField">
      <span>Voice model</span>
      <select id="voice-model">
        <option value="">— pick a model —</option>
        ${modelGroups()
          .map(
            ([provider, models]) =>
              `<optgroup label="${esc(provider)}">${models
                .map(
                  (m) =>
                    `<option value="${esc(modelKey(m))}" ${modelKey(m) === v.model ? "selected" : ""}>${esc(
                      m.name ?? m.modelID,
                    )}</option>`,
                )
                .join("")}</optgroup>`,
          )
          .join("")}
      </select>
    </label>

    <div class="setGrid">
      <label class="setField"><span>Budget per rewrite (ms)</span>
        <input id="voice-budget" class="setInput" type="number" min="1000" step="500" value="${Number(v.budgetMs) || 12000}" />
      </label>
      <label class="setField"><span>Longest reply to rewrite (characters)</span>
        <input id="voice-chars" class="setInput" type="number" min="200" step="100" value="${Number(v.maxRewriteChars) || 1500}" />
      </label>
      <label class="setField"><span>Rewrites per page load</span>
        <input id="voice-perreq" class="setInput" type="number" min="1" max="10" value="${Number(v.maxPerRequest) || 3}" />
      </label>
    </div>

    <div class="setActions">
      <button id="voice-save" class="primary">Save</button>
      <button id="voice-off">Turn off</button>
    </div>
    <p class="setMuted">A rewritten reply carries a small “voice” tag; click it to read what the model wrote.</p>`;

  const save = async (patch) => {
    try {
      const res = await fetch("/api/voice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      state.voice = await res.json();
      note("Saved.", "ok");
      document.dispatchEvent(new CustomEvent("clawcode:changed"));
      await renderVoice();
    } catch (err) {
      note("Failed: " + err.message, "err");
    }
  };

  $("voice-save").onclick = () =>
    save({
      mode: $("voice-mode").value,
      model: $("voice-model").value,
      budgetMs: Number($("voice-budget").value) || 12000,
      maxRewriteChars: Number($("voice-chars").value) || 1500,
      maxPerRequest: Number($("voice-perreq").value) || 3,
    });
  $("voice-off").onclick = () => save({ mode: "off" });
}

/* ---------- agents ---------- */

// The panel edits the config file, not the runtime API: steps, instructions and
// permission rules only exist there, and the engine picks them up on reload.
async function loadAgentFile(force = false) {
  if (state.fileConfig && !force) return;
  try {
    const { text, path } = await readConfigFile();
    state.fileConfig = text ? JSON.parse(text) : {};
    state.filePath = path ?? "";
    state.fileError = "";
  } catch (err) {
    state.fileConfig = {}; // dev server without the config-file endpoint
    state.fileError = err.message;
  }
}

function agentGroups() {
  const list = state.agents ?? [];
  const primary = list.filter((a) => !a.hidden && a.mode !== "subagent");
  const subagents = list.filter((a) => !a.hidden && a.mode === "subagent");
  const internal = list.filter((a) => a.hidden || UTILITY_AGENTS.includes(a.id));
  return [
    ["Primary agents", primary, "Answer in the chat."],
    ["Subagents", subagents, "Started by tools such as explore or task."],
    ["Internal", internal, "Run by the engine itself: titles, summaries, compaction."],
  ].filter(([, rows]) => rows.length);
}

function modelOptions(selected) {
  const groups = modelGroups()
    .map(
      ([provider, models]) =>
        `<optgroup label="${esc(provider)}">${models
          .map((m) => {
            const key = modelKey(m);
            return `<option value="${esc(key)}" ${key === selected ? "selected" : ""}>${esc(m.name ?? m.modelID)}</option>`;
          })
          .join("")}</optgroup>`,
    )
    .join("");
  return `<option value="">engine default</option>${groups}`;
}

function ruleRow(agentID, rule) {
  return `<div class="agentRule" data-rule data-agent="${esc(agentID)}">
    <select data-rule-field="effect">${EFFECTS.map(
      (e) => `<option value="${e}" ${rule.effect === e ? "selected" : ""}>${e}</option>`,
    ).join("")}</select>
    <input data-rule-field="action" value="${esc(rule.action)}" placeholder="tool.use" spellcheck="false" />
    <input data-rule-field="resource" value="${esc(rule.resource)}" placeholder="shell:git *" spellcheck="false" />
    <button class="danger" data-del-rule title="Remove rule">✕</button>
  </div>`;
}

function agentCard(agent, config) {
  const id = esc(agent.id);
  const values = readAgent(config, agent.id);
  const state_ = [values.disabled ? "disabled" : "", values.hidden ? "hidden" : ""].filter(Boolean).join(" · ");
  return `<div class="agentCard" data-card="${id}">
    <div class="agentCardHead">
      <strong>${esc(agent.name ?? agent.id)}</strong>
      <span class="setMuted">${esc(agent.id)}${state_ ? " · " + esc(state_) : ""}</span>
    </div>
    <div class="setGrid">
      <label class="setField"><span>Model</span>
        <select class="setInline" data-field="model">${modelOptions(values.model)}</select>
      </label>
      <label class="setField"><span>Mode</span>
        <select data-field="mode">
          <option value="" ${values.mode ? "" : "selected"}>engine default</option>
          ${MODES.map((m) => `<option value="${m}" ${values.mode === m ? "selected" : ""}>${m}</option>`).join("")}
        </select>
      </label>
      <label class="setField"><span>Max steps</span>
        <input data-field="steps" inputmode="numeric" placeholder="engine default" value="${esc(values.steps)}" />
      </label>
      <label class="setField"><span>Description</span>
        <input data-field="description" placeholder="short line in the agent list" value="${esc(values.description)}" />
      </label>
      <label class="setField wide"><span>Instructions, added to the prompt while this agent is selected</span>
        <textarea data-field="system" rows="2">${esc(values.system)}</textarea>
      </label>
    </div>
    <div class="setChecks">
      <label class="setCheck"><input type="checkbox" data-field="hidden" ${values.hidden ? "checked" : ""} /><span>Hidden</span></label>
      <label class="setCheck"><input type="checkbox" data-field="disabled" ${values.disabled ? "checked" : ""} /><span>Disabled</span></label>
    </div>
    <div class="agentRules" data-rules="${id}">${values.permissions.map((r) => ruleRow(agent.id, r)).join("")}</div>
    <div class="setActions">
      <button data-add-rule="${id}">Add permission rule</button>
    </div>
  </div>`;
}

function collectAgent(card) {
  const field = (name) => card.querySelector(`[data-field="${name}"]`);
  return {
    model: field("model")?.value ?? "",
    mode: field("mode")?.value ?? "",
    steps: field("steps")?.value ?? "",
    hidden: Boolean(field("hidden")?.checked),
    disabled: Boolean(field("disabled")?.checked),
    description: field("description")?.value ?? "",
    system: field("system")?.value ?? "",
    permissions: [...card.querySelectorAll("[data-rule]")].map((row) => ({
      effect: row.querySelector('[data-rule-field="effect"]').value,
      action: row.querySelector('[data-rule-field="action"]').value,
      resource: row.querySelector('[data-rule-field="resource"]').value,
    })),
  };
}

function renderAgents() {
  const config = state.fileConfig ?? {};
  const groups = agentGroups();
  $("settings-content").innerHTML = `
    <h3>Small tasks</h3>
    <p class="setMuted">Titles, summaries and the compaction pass run on their own model. A cheap or local model keeps long sessions affordable.</p>
    <label class="setField">
      <span>Utility model</span>
      <select id="agent-utility">${modelOptions(utilityModel(config))}</select>
    </label>
    ${
      state.fileError
        ? `<p class="setError">Config file not reachable (${esc(state.fileError)}). Changes cannot be saved here.</p>`
        : `<p class="setMuted">Editing ${esc(state.filePath || "the engine config file")}.</p>`
    }

    ${groups
      .map(
        ([title, rows, hint]) => `
      <h3>${esc(title)}</h3>
      <p class="setMuted">${esc(hint)}</p>
      ${rows.map((a) => agentCard(a, config)).join("")}`,
      )
      .join("")}

    <div class="setActions">
      <button id="agents-save" class="primary" ${state.fileError ? "disabled" : ""}>Save all</button>
    </div>`;

  const box = $("settings-content");
  // #settings-content is the same element for every tab, so the delegated listener
  // is installed once instead of once per render.
  if (!box.dataset.agentHandlers) {
    box.dataset.agentHandlers = "1";
    box.addEventListener("click", (event) => {
      const add = event.target.closest("[data-add-rule]");
      if (add) {
        const list = box.querySelector(`[data-rules="${CSS.escape(add.dataset.addRule)}"]`);
        if (list) list.insertAdjacentHTML("beforeend", ruleRow(add.dataset.addRule, newRule()));
        return;
      }
      const remove = event.target.closest("[data-del-rule]");
      if (remove) remove.closest("[data-rule]")?.remove();
    });
  }

  $("agents-save").onclick = async () => {
    try {
      const { text } = await readConfigFile();
      const doc = text ? JSON.parse(text) : {};
      for (const card of box.querySelectorAll("[data-card]")) {
        writeAgent(doc, card.dataset.card, collectAgent(card));
      }
      setUtilityModel(doc, $("agent-utility").value);
      await writeConfigFile(JSON.stringify(doc, null, 2) + "\n");
      await send("/location/reload", "POST", {});
      state.config = null;
      state.fileConfig = null;
      await loadBasics();
      await loadAgentFile(true);
      note("Agent settings saved.", "ok");
      document.dispatchEvent(new CustomEvent("clawcode:changed"));
      renderAgents();
    } catch (err) {
      note("Failed: " + err.message, "err");
    }
  };
}

/* ---------- providers ---------- */

function mask(value) {
  const kind = value?.type ?? "value";
  return kind === "key" ? "•••• key set" : `•••• ${kind}`;
}

function renderProviders() {
  const providers = state.providers ?? [];
  const creds = state.credentials ?? [];
  $("settings-content").innerHTML = `
    <h3>Providers</h3>
    <div class="provList">
      ${providers
        .map(
          (p) => `<div class="provRow">
            <div class="provMain">
              <strong>${esc(p.name ?? p.id)}</strong>
              <span class="setMuted">${esc(p.id)} · ${esc(p.activation ?? "")}</span>
            </div>
            <span class="chip small">${esc(p.activation === "enabled" ? "enabled" : p.activation ?? "")}</span>
          </div>`,
        )
        .join("")}
    </div>

    <h3>Keys</h3>
    <p class="setMuted">Values are never shown here, only that a key exists.</p>
    <div class="credList">
      ${
        creds.length
          ? creds
              .map(
                (c) => `<div class="credRow">
                  <div class="provMain">
                    <strong>${esc(c.label ?? c.integrationID)}</strong>
                    <span class="setMuted">${esc(c.integrationID)} · ${esc(mask(c.value))}</span>
                  </div>
                  <div class="credBtns">
                    ${c.active ? `<span class="chip small ok">active</span>` : `<button data-act="${esc(c.id)}">Activate</button>`}
                    <button data-del="${esc(c.id)}" class="danger">Delete</button>
                  </div>
                </div>`,
              )
              .join("")
          : `<p class="setMuted">No keys stored.</p>`
      }
    </div>

    <h3>Add a key</h3>
    <div class="setGrid">
      <label class="setField"><span>Integration</span>
        <input id="cred-integration" class="setInput" list="cred-integrations" placeholder="ollama-cloud, openrouter, …" />
        <datalist id="cred-integrations">
          ${providers.map((p) => `<option value="${esc(p.id)}"></option>`).join("")}
        </datalist>
      </label>
      <label class="setField"><span>Label</span>
        <input id="cred-label" class="setInput" placeholder="optional" />
      </label>
      <label class="setField wide"><span>Key</span>
        <input id="cred-key" class="setInput" type="password" autocomplete="off" placeholder="paste the key here" />
      </label>
      <label class="setCheck"><input type="checkbox" id="cred-activate" checked /><span>Activate right away</span></label>
    </div>
    <div class="setActions">
      <button id="cred-save" class="primary">Store key</button>
    </div>`;

  $("settings-content")
    .querySelectorAll("button[data-act]")
    .forEach((b) => (b.onclick = () => credentialAction(() => send(`/credential/${b.dataset.act}/activate`, "POST", {}), "Activated.")));
  $("settings-content")
    .querySelectorAll("button[data-del]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          credentialAction(() => send(`/credential/${b.dataset.del}`, "DELETE"), "Deleted.")),
    );

  $("cred-save").onclick = async () => {
    const integrationID = $("cred-integration").value.trim();
    const key = $("cred-key").value.trim();
    if (!integrationID || !key) {
      note("Integration and key are required.", "err");
      return;
    }
    await credentialAction(
      () =>
        send("/credential", "POST", {
          integrationID,
          label: $("cred-label").value.trim() || undefined,
          value: { type: "key", key },
          activate: $("cred-activate").checked,
        }),
      "Key stored.",
    );
    $("cred-key").value = "";
  };
}

async function credentialAction(fn, okText) {
  try {
    await fn();
    note(okText, "ok");
    state.models = null; // a new key can bring new models
    // The engine only picks up a new key after reloading its location, otherwise
    // the provider keeps its old (empty) model catalog.
    try {
      await send("/location/reload", "POST", {});
    } catch {}
    await loadCredentials();
    renderProviders();
    document.dispatchEvent(new CustomEvent("clawcode:changed"));
  } catch (err) {
    note("Failed: " + err.message, "err");
  }
}

/* ---------- mcp ---------- */

function mcpStatusClass(status) {
  const s = typeof status === "string" ? status : status?.status ?? "unknown";
  if (s === "connected") return "ok";
  if (s === "needs_auth") return "warn";
  if (s === "failed" || s === "error") return "err";
  return "";
}

function renderMcp() {
  const servers = state.mcp ?? [];
  $("settings-content").innerHTML = `
    <h3>MCP servers</h3>
    <p class="setMuted">Servers come from the engine config. A disabled server is kept but never started.</p>
    <div class="mcpList">
      ${
        servers.length
          ? servers
              .map((s) => {
                const cfg = s.config ?? {};
                const status = s.status?.status ?? "unknown";
                const detail =
                  cfg.type === "local"
                    ? (cfg.command ?? []).join(" ")
                    : cfg.url ?? "";
                return `<div class="mcpCard">
                  <div class="mcpHead">
                    <strong>${esc(s.name)}</strong>
                    <span class="chip small ${mcpStatusClass(s.status)}">${esc(status)}</span>
                    ${cfg.disabled ? `<span class="chip small">disabled</span>` : ""}
                  </div>
                  <div class="mcpDetail">${esc(String(detail).slice(0, 220))}</div>
                  ${s.status?.error ? `<div class="setError small">${esc(s.status.error)}</div>` : ""}
                  <div class="mcpBtns">
                    <button data-toggle="${esc(s.name)}" data-disabled="${cfg.disabled ? "1" : "0"}">
                      ${cfg.disabled ? "Enable" : "Disable"}
                    </button>
                    <button data-connect="${esc(s.name)}" ${cfg.disabled ? "disabled" : ""}>Connect</button>
                    <button data-disconnect="${esc(s.name)}" ${cfg.disabled ? "disabled" : ""}>Disconnect</button>
                    <button data-remove="${esc(s.name)}" class="danger">Remove</button>
                  </div>
                </div>`;
              })
              .join("")
          : `<p class="setMuted">No MCP servers configured.</p>`
      }
    </div>

    <h3>Add a server</h3>
    <div class="setGrid">
      <label class="setField"><span>Name</span><input id="mcp-name" class="setInput" placeholder="my-server" /></label>
      <label class="setField"><span>Type</span>
        <select id="mcp-type">
          <option value="local">local (command)</option>
          <option value="remote">remote (url)</option>
        </select>
      </label>
      <label class="setField wide"><span>Command or URL</span>
        <input id="mcp-target" class="setInput" placeholder="node /path/server.mjs   ·   https://example.org/mcp" />
      </label>
    </div>
    <div class="setActions"><button id="mcp-add" class="primary">Add server</button></div>`;

  const reload = async (msg, err) => {
    note(msg ?? "", err ? "err" : "ok");
    state.config = null;
    await loadBasics();
    await loadMcp();
    renderMcp();
    document.dispatchEvent(new CustomEvent("clawcode:changed"));
  };

  $("settings-content")
    .querySelectorAll("button[data-toggle]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          const name = b.dataset.toggle;
          const server = servers.find((s) => s.name === name);
          const disabled = b.dataset.disabled !== "1";
          try {
            await persistConfig((all) => {
              const entry = { ...all[name] };
              delete entry.disabled;
              entry.enabled = !disabled;
              all[name] = entry;
            });
            await loadBasics();
            await reload(`${name}: ${disabled ? "disabled" : "enabled"}.`);
          } catch (err) {
            note("Failed: " + err.message, "err");
          }
        }),
    );

  $("settings-content")
    .querySelectorAll("button[data-connect]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await send(`/experimental/mcp/${encodeURIComponent(b.dataset.connect)}/connect${q()}`, "POST", {});
            await reload("Connected.");
          } catch (err) {
            note("Failed: " + err.message, "err");
          }
        }),
    );
  $("settings-content")
    .querySelectorAll("button[data-disconnect]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await send(`/experimental/mcp/${encodeURIComponent(b.dataset.disconnect)}/disconnect${q()}`, "POST", {});
            await reload("Disconnected.");
          } catch (err) {
            note("Failed: " + err.message, "err");
          }
        }),
    );
  $("settings-content")
    .querySelectorAll("button[data-remove]")
    .forEach(
      (b) =>
        (b.onclick = async () => {
          const name = b.dataset.remove;
          // Two clicks instead of a confirm dialog: first arms, second removes.
          if (b.dataset.armed !== "1") {
            b.dataset.armed = "1";
            b.textContent = `Really remove ${name}?`;
            setTimeout(() => {
              if (!b.isConnected) return;
              b.dataset.armed = "0";
              b.textContent = "Remove";
            }, 4000);
            return;
          }
          try {
            await persistConfig((all) => {
              delete all[name];
            });
            await loadBasics();
            await reload(`${name} removed.`);
          } catch (err) {
            note("Failed: " + err.message, "err");
          }
        }),
    );

  $("mcp-add").onclick = async () => {
    const name = $("mcp-name").value.trim();
    const type = $("mcp-type").value;
    const target = $("mcp-target").value.trim();
    if (!name || !target) {
      note("Name and command/url are required.", "err");
      return;
    }
    const config =
      type === "local"
        ? { type: "local", command: target.split(/\s+/), enabled: true }
        : { type: "remote", url: target, enabled: true };
    try {
      await persistConfig((all) => {
        all[name] = config;
      });
      $("mcp-name").value = "";
      $("mcp-target").value = "";
      await loadBasics();
      await reload(`${name} added.`);
    } catch (err) {
      note("Failed: " + err.message, "err");
    }
  };
}

/* ---------- obsidian ---------- */

function since(ms) {
  const diff = Date.now() - ms;
  const min = Math.round(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(ms).toISOString().slice(0, 10);
}

async function readObsidian() {
  const res = await fetch("/api/obsidian", { cache: "no-store" });
  if (!res.ok) throw new Error(`obsidian: ${res.status}`);
  return res.json();
}

async function renderObsidian() {
  let data;
  try {
    data = await readObsidian();
  } catch (err) {
    $("settings-content").innerHTML = `<p class="setError">Obsidian not reachable: ${esc(err.message)}</p>`;
    return;
  }
  state.obsidian = data;
  const notes = data.recent ?? [];
  $("settings-content").innerHTML = `
    <h3>Obsidian</h3>
    <p class="setMuted">A vault is a folder of Markdown files. The app reads it and appends to today's note; Obsidian itself is not required.</p>

    <label class="setField">
      <span>Vault folder</span>
      <input id="ob-vault" class="setInput" value="${esc(data.vault ?? "")}" placeholder="/home/you/Obsidian/MyVault" spellcheck="false" />
    </label>
    ${
      (data.available ?? []).length
        ? `<div class="setActions">${data.available
            .map((p) => `<button data-vault="${esc(p)}">${esc(p.replace(/^\/home\/[^/]+\//, "~/"))}</button>`)
            .join("")}</div>`
        : ""
    }
    <div class="setActions">
      <button id="ob-save" class="primary">Use this vault</button>
      <span class="setMuted">${data.exists ? `${data.notes} Markdown files · ${data.writable ? "writable" : "read-only"}` : "no vault found"}</span>
    </div>

    <h3>Today's note</h3>
    <p class="setMuted">${esc(data.daily?.path ?? "–")}</p>
    <label class="setField wide">
      <span>Append a line</span>
      <textarea id="ob-text" rows="2" placeholder="What happened?"></textarea>
    </label>
    <div class="setActions">
      <button id="ob-append" ${data.exists && data.writable ? "" : "disabled"}>Append</button>
    </div>

    <h3>Recent notes</h3>
    <div class="agentList">
      ${
        notes.length
          ? notes
              .map(
                (n) => `<div class="agentRow">
                  <div class="agentMain">
                    <strong>${esc(n.title)}</strong>
                    <span class="setMuted">${esc(n.file)}</span>
                  </div>
                  <span class="setMuted">${esc(since(n.mtime))}</span>
                </div>`,
              )
              .join("")
          : `<p class="setMuted">No Markdown files in this vault yet.</p>`
      }
    </div>`;

  $("ob-save").onclick = async () => {
    try {
      const res = await fetch("/api/obsidian", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vault: $("ob-vault").value }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.status);
      note("Vault set.", "ok");
      await renderObsidian();
    } catch (err) {
      note("Failed: " + err.message, "err");
    }
  };

  $("settings-content").querySelectorAll("button[data-vault]").forEach((b) => {
    b.onclick = () => {
      $("ob-vault").value = b.dataset.vault;
      $("ob-save").click();
    };
  });

  $("ob-append").onclick = async () => {
    const text = $("ob-text").value.trim();
    if (!text) {
      note("Nothing to append.", "err");
      return;
    }
    try {
      const res = await fetch("/api/obsidian/note", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.status);
      $("ob-text").value = "";
      note(`Appended to ${body.file.split("/").pop()}.`, "ok");
      await renderObsidian();
    } catch (err) {
      note("Failed: " + err.message, "err");
    }
  };
}
