// Model picker for the open session. The engine keeps one model per session, not
// per message, so this switches the session's model from here on.

import { $, esc, fetchModels } from "./ui.mjs";

const state = { models: null, open: false, session: null };

const key = (m) => `${m.providerID}/${m.modelID}`;

async function loadModels(directory, force = false) {
  if (state.models && state.models.length && !force) return state.models;
  const list = await fetchModels(directory);
  // An empty answer means the engine is still building its catalog (a few
  // seconds after start) or the provider has no key yet. Never cache that.
  if (list.length) state.models = list;
  return list;
}

/** A new key or a provider change invalidates the cached catalog. */
export function invalidateModels() {
  state.models = null;
}

function popover() {
  let el = $("model-pop");
  if (el) return el;

  el = document.createElement("div");
  el.id = "model-pop";
  el.className = "modelPop";
  el.hidden = true;
  el.innerHTML = `
    <header class="modelPopHead">
      <input id="model-pop-filter" class="setInput" placeholder="Filter models …" spellcheck="false" />
      <button id="model-pop-close" class="iconBtn" title="Close (Esc)">✕</button>
    </header>
    <div id="model-pop-list" class="modelPopList"></div>
    <footer class="modelPopFoot setMuted"></footer>`;
  document.body.appendChild(el);

  $("model-pop-close").onclick = closeModelPicker;
  $("model-pop-filter").oninput = (e) => draw(e.target.value);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) closeModelPicker();
  });
  document.addEventListener("click", (e) => {
    if (!state.open) return;
    if (el.contains(e.target) || e.target.closest("#chip-model")) return;
    closeModelPicker();
  });
  return el;
}

export async function openModelPicker(session, anchor) {
  if (!session?.id) return;
  state.session = session;
  state.open = true;
  const el = popover();
  el.hidden = false;

  const rect = anchor?.getBoundingClientRect();
  if (rect) {
    el.style.top = `${Math.round(rect.bottom + 8)}px`;
    el.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;
  }

  $("model-pop-list").innerHTML = `<p class="setMuted" style="padding:10px 12px">Loading …</p>`;
  let models = await loadModels(session.location?.directory);

  // The catalog appears a moment after the engine starts; keep asking instead of
  // showing an empty picker.
  let attempt = 0;
  while (!models.length && attempt < 6 && state.open) {
    attempt++;
    const foot = document.querySelector("#model-pop .modelPopFoot");
    if (foot) foot.textContent = `waiting for the model catalog … (${attempt}/6)`;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    models = await loadModels(session.location?.directory, true);
  }
  if (state.session !== session) return;
  $("model-pop-filter").value = "";
  $("model-pop-filter").focus();
  $("model-pop-list").dataset.current = session.model ? key({ providerID: session.model.providerID, modelID: session.model.modelID ?? session.model.id }) : "";
  draw("", models);
}

export function closeModelPicker() {
  state.open = false;
  const el = $("model-pop");
  if (el) el.hidden = true;
}

function draw(filter = "", models = state.models ?? []) {
  const list = $("model-pop-list");
  if (!list) return;
  const current = list.dataset.current ?? "";
  const needle = filter.trim().toLowerCase();

  const groups = new Map();
  for (const m of models) {
    if (needle && !key(m).toLowerCase().includes(needle) && !(m.name ?? "").toLowerCase().includes(needle)) continue;
    if (!groups.has(m.providerID)) groups.set(m.providerID, []);
    groups.get(m.providerID).push(m);
  }

  if (!groups.size) {
    list.innerHTML = `<p class="setMuted" style="padding:10px 12px">Nothing matches.</p>`;
    return;
  }

  list.innerHTML = [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(
      ([provider, items]) => `<div class="modelPopGroup">
        <div class="modelProvider">${esc(provider)}</div>
        ${items
          .map(
            (m) => `<button class="modelPopRow ${key(m) === current ? "active" : ""}" data-model="${esc(key(m))}">
              <span class="modelName">${esc(m.name ?? m.modelID)}</span>
              <span class="modelId">${esc(m.modelID)}</span>
            </button>`,
          )
          .join("")}
      </div>`,
    )
    .join("");

  list.querySelectorAll("button[data-model]").forEach((btn) => {
    btn.onclick = () => choose(btn.dataset.model);
  });

  const foot = document.querySelector("#model-pop .modelPopFoot");
  if (foot) foot.textContent = `${models.length} models · applies to this session from here on`;
}

async function choose(modelKey) {
  const [providerID, ...rest] = modelKey.split("/");
  const id = rest.join("/");
  try {
    const res = await fetch(`/rpc/session/${state.session.id}/model`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: { providerID, id } }),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const list = $("model-pop-list");
    if (list) list.dataset.current = modelKey;
    closeModelPicker();
    document.dispatchEvent(new CustomEvent("clawcode:changed"));
  } catch (err) {
    const foot = document.querySelector("#model-pop .modelPopFoot");
    if (foot) foot.textContent = "Failed: " + err.message;
  }
}
