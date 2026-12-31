// Changes panel: what the agent changed in the session's working directory.
// Uses the engine's own vcs endpoints, so it shows exactly what it shows.

const $ = (id) => document.getElementById(id);

const state = {
  open: false,
  directory: null,
  mode: "working",
  status: [],
  patches: new Map(),
  active: null,
};

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function get(path) {
  const res = await fetch(`/rpc${path}`, { headers: { "content-type": "application/json" } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 120)}`);
  return JSON.parse(text);
}

const loc = () => `?location%5Bdirectory%5D=${encodeURIComponent(state.directory)}`;

export async function openChanges(session) {
  if (!session?.location?.directory) return 0;
  state.directory = session.location.directory;
  const overlay = shell();
  overlay.hidden = false;
  document.body.classList.add("changes-open");
  state.open = true;
  await load();
  return state.status.length;
}

export function closeChanges() {
  state.open = false;
  const overlay = $("changes");
  if (overlay) overlay.hidden = true;
  document.body.classList.remove("changes-open");
}

export function changeCount() {
  return state.status.length;
}

/** Cheap background count for the header chip, one status call. */
export async function refreshCount(session) {
  const dir = session?.location?.directory;
  if (!dir) return 0;
  try {
    const res = await fetch(`/rpc/vcs/status?location%5Bdirectory%5D=${encodeURIComponent(dir)}`);
    if (!res.ok) return 0;
    const json = await res.json();
    state.directory = state.directory ?? dir;
    state.status = json.data ?? [];
    updateBadge();
    return state.status.length;
  } catch {
    return 0;
  }
}

function shell() {
  let overlay = $("changes");
  if (overlay) return overlay;

  overlay = document.createElement("div");
  overlay.id = "changes";
  overlay.className = "changesBackdrop";
  overlay.hidden = true;
  overlay.innerHTML = `
    <aside class="changesPanel" role="dialog" aria-label="Changes">
      <header class="chHead">
        <div class="chTitle">
          <h2>Changes</h2>
          <input id="ch-path" class="chPath" spellcheck="false" title="Directory to inspect (Enter to load)" />
        </div>
        <div class="chTools">
          <select id="ch-mode" class="setInline">
            <option value="working">uncommitted</option>
            <option value="branch">whole branch</option>
            <option value="committed">last commit</option>
          </select>
          <button id="ch-refresh" class="iconBtn" title="Reload">⟳</button>
          <button id="ch-close" class="iconBtn" title="Close (Esc)">✕</button>
        </div>
      </header>
      <div class="chBody">
        <ul id="ch-files" class="chFiles"></ul>
        <div id="ch-diff" class="chDiff"><p class="setMuted">Pick a file.</p></div>
      </div>
    </aside>`;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeChanges();
  });
  $("ch-close").onclick = closeChanges;
  $("ch-path").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const value = e.target.value.trim();
    if (!value || value === state.directory) return;
    state.directory = value;
    state.active = null;
    load();
  });
  $("ch-refresh").onclick = () => load();
  $("ch-mode").onchange = () => {
    state.mode = $("ch-mode").value;
    state.active = null;
    load();
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) closeChanges();
  });
  return overlay;
}

async function load() {
  const files = $("ch-files");
  const diff = $("ch-diff");
  if (!files || !diff) return;
  const pathInput = $("ch-path");
  if (pathInput && document.activeElement !== pathInput) pathInput.value = state.directory ?? "";
  files.innerHTML = `<li class="setMuted">Loading …</li>`;
  diff.innerHTML = "";
  state.patches.clear();

  try {
    const [status, patch] = await Promise.all([
      get(`/vcs/status${loc()}`).catch(() => ({ data: [] })),
      get(`/vcs/diff${loc()}&mode=${state.mode}&context=3`).catch(() => ({ data: [] })),
    ]);
    state.status = status.data ?? [];
    for (const entry of patch.data ?? []) state.patches.set(entry.file, entry.patch ?? "");
  } catch (err) {
    files.innerHTML = `<li class="setError">${esc(err.message)}</li>`;
    return;
  }

  if (!state.status.length) {
    files.innerHTML = `<li class="setMuted">Nothing changed in this ${state.mode === "working" ? "working tree" : "range"}.</li>`;
    diff.innerHTML = `<p class="setMuted">Clean.</p>`;
    updateBadge();
    return;
  }

  files.innerHTML = state.status
    .map(
      (entry) => `<li class="chFile ${state.active === entry.file ? "active" : ""}" data-file="${esc(entry.file)}">
        <span class="chName">${esc(entry.file)}</span>
        <span class="chStat">
          <span class="chStatus ${esc(entry.status)}">${esc(entry.status[0].toUpperCase())}</span>
          <span class="chAdd">+${entry.additions}</span>
          <span class="chDel">−${entry.deletions}</span>
        </span>
      </li>`,
    )
    .join("");

  files.querySelectorAll(".chFile").forEach((li) => {
    li.onclick = () => select(li.dataset.file);
  });

  updateBadge();
  await select(state.active && state.status.some((s) => s.file === state.active) ? state.active : state.status[0].file);
}

async function select(file) {
  state.active = file;
  document.querySelectorAll("#ch-files .chFile").forEach((li) => li.classList.toggle("active", li.dataset.file === file));
  const target = $("ch-diff");
  if (!target) return;

  let patch = state.patches.get(file);
  if (patch === undefined) {
    try {
      const res = await get(`/vcs/diff${loc()}&mode=${state.mode}&context=3`);
      state.patches.clear();
      for (const entry of res.data ?? []) state.patches.set(entry.file, entry.patch ?? "");
      patch = state.patches.get(file) ?? "";
    } catch (err) {
      target.innerHTML = `<p class="setError">${esc(err.message)}</p>`;
      return;
    }
  }

  target.innerHTML = patch ? renderPatch(patch) : `<p class="setMuted">No text diff for this file.</p>`;
  target.scrollTop = 0;
}

function renderPatch(patch) {
  const lines = String(patch).split("\n");
  const rows = [];
  for (const line of lines) {
    if (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("--- ") || line.startsWith("+++ ")) {
      continue;
    }
    let cls = "ctx";
    if (line.startsWith("@@")) cls = "hunk";
    else if (line.startsWith("+")) cls = "add";
    else if (line.startsWith("-")) cls = "del";
    rows.push(`<div class="dLine ${cls}">${esc(line) || "&nbsp;"}</div>`);
  }
  return `<div class="diffBody">${rows.join("")}</div>`;
}

function updateBadge() {
  const chip = $("chip-changes");
  if (!chip) return;
  const n = state.status.length;
  chip.hidden = n === 0;
  chip.textContent = `${n} change${n === 1 ? "" : "s"}`;
}
