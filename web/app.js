import { markdown } from "./markdown.js";
import { openSettings } from "./settings.js";
import { openChanges, refreshCount } from "./changes.js";
import { $, api, esc as escape, fmtNum, timeAgo } from "./ui.mjs";
import { openTerminal } from "./terminal.js";
import { openModelPicker, invalidateModels } from "./models.js";
import { DEFAULT_MODEL, splitModel } from "./defaults.mjs";


const state = { sessions: [], current: null, messages: [], permissions: [], renderedCount: -1, stream: null };


/* ---------- Header and sidebar ---------- */

async function loadStatus() {
  try {
    const s = await (await fetch("/api/status")).json();
    $("version").textContent = s.commit?.short
      ? `Version ${s.commit.short}`
      : `Client ${s.app ?? "?"}`;
    if (s.home) globalThis.__clawcodeHome = s.home;
  } catch {}
}

async function loadSessions() {
  let data = [];
  const search = ($("session-search")?.value ?? "").trim();
  try {
    // Without the flag the engine returns archived sessions too, so the sidebar
    // would keep showing an archived session.
    const params = new URLSearchParams({ archived: "false" });
    if (search) params.set("search", search);
    data = (await (await api(`/session?${params}`)).json()).data ?? [];
  } catch {}

  state.sessions = data.sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0));
  $("session-count").textContent = String(state.sessions.length);

  // While a title is being edited, the periodic refresh must not rebuild the
  // list: it would destroy the input mid-typing.
  if (document.querySelector(".sRename")) return;

  const list = $("sessions");
  list.innerHTML = "";
  for (const s of state.sessions) {
    const li = document.createElement("li");
    li.className = "session" + (state.current === s.id ? " active" : "");
    const title = (s.title || s.location?.directory || s.id).split("/").pop();
    li.innerHTML = `<span class="sTitle">${escape(title)}</span>
      <span class="sMeta">${escape(s.model?.modelID ?? s.model?.id ?? "")} · ${timeAgo(s.time?.updated)}</span>
      <span class="sActions">
        <button class="sAction" data-rename="${escape(s.id)}" title="Rename">✎</button>
        <button class="sAction" data-archive="${escape(s.id)}" title="Archive">🗄</button>
      </span>`;
    li.onclick = (event) => {
      if (event.target.closest(".sAction")) return;
      openSession(s.id);
    };
    li.querySelector("button[data-rename]").onclick = (event) => {
      event.stopPropagation();
      startRename(li, s);
    };
    li.querySelector("button[data-archive]").onclick = async (event) => {
      event.stopPropagation();
      await archiveSession(s);
    };
    list.appendChild(li);
  }

  const wanted = new URLSearchParams(location.search).get("session");
  if (wanted && state.sessions.some((s) => s.id === wanted) && state.current !== wanted) {
    openSession(wanted);
    return;
  }
  if (!state.current && state.sessions.length) openSession(state.sessions[0].id);
}

/* ---------- Messages ---------- */

function partHtml(p) {
  if (p.type === "text") {
    if (p.voice && p.original) {
      return `<div class="bubble md"><button class="voiceTag" data-voice-toggle title="Show the reply the model wrote">voice</button>${markdown(
        p.text,
      )}<div class="voiceOriginal" hidden>${markdown(p.original)}</div></div>`;
    }
    return `<div class="bubble md">${markdown(p.text)}</div>`;
  }
  if (p.type === "reasoning")
    return `<details class="reasoning"><summary>Reasoning</summary><div class="md small">${markdown(p.text)}</div></details>`;
  if (p.type === "tool") {
    const st = p.state ?? {};
    const status = st.status ?? "?";
    const input = st.input ? JSON.stringify(st.input, null, 1) : "";
    const output = st.output ? (typeof st.output === "string" ? st.output : JSON.stringify(st.output, null, 1)) : "";
    return `<details class="tool ${escape(status)}"${status === "running" ? " open" : ""}>
      <summary><span class="toolName">${escape(p.name)}</span><span class="toolState">${escape(status)}</span></summary>
      ${input ? `<pre class="toolIn">${escape(input.slice(0, 1500))}</pre>` : ""}
      ${output ? `<pre class="toolOut">${escape(output.slice(0, 3000))}</pre>` : ""}
    </details>`;
  }
  if (p.type === "file" || p.type === "image")
    return `<div class="fileNote">📎 ${escape(p.name ?? p.path ?? p.type)}</div>`;
  return "";
}

const MAX_INLINE_IMAGE = 6 * 1024 * 1024;

function fileHtml(file) {
  const name = escape(file?.name ?? file?.source?.uri ?? "file");
  const mime = String(file?.mime ?? "");
  const b64 = file?.data ?? "";
  const bytes = b64 ? Math.round((b64.length * 3) / 4) : 0;
  const size = bytes ? (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(0)} KB`) : "";

  if (mime.startsWith("image/") && b64.length && b64.length < MAX_INLINE_IMAGE) {
    return `<figure class="attachment image">
      <img src="data:${escape(mime)};base64,${b64}" alt="${name}" loading="lazy" />
      <figcaption>${name}${size ? ` · ${size}` : ""}</figcaption>
    </figure>`;
  }

  if (mime.startsWith("text/") && b64.length && b64.length < 200_000) {
    let text = "";
    try {
      text = decodeURIComponent(escape(atob(b64)));
    } catch {}
    return `<details class="attachment text"><summary>${name}${size ? ` · ${size}` : ""}</summary><pre>${escape(
      text.slice(0, 4000),
    )}</pre></details>`;
  }

  return `<div class="attachment file"><span class="fileIcon">📄</span><span>${name}</span><span class="muted">${
    mime || "file"
  }${size ? ` · ${size}` : ""}</span></div>`;
}

function render() {
  const box = $("transcript");
  if (!state.messages.length) {
    box.innerHTML = `<div class="empty"><p><strong>New session.</strong></p><p class="muted">Write the first message below.</p></div>`;
    return;
  }
  const stick = box.scrollTop + box.clientHeight > box.scrollHeight - 120;
  box.innerHTML = state.messages
    .map((m) => {
      if (m.type === "idle") return "";
      const role = m.type === "user" ? "user" : "assistant";
      const parts = Array.isArray(m.content) ? m.content : [];
      const body =
        role === "user"
          ? [m.text ? `<div class="bubble md">${markdown(m.text)}</div>` : "", ...(m.files ?? []).map(fileHtml)].join("")
          : parts.map(partHtml).join("");
      if (!body) return "";
      return `<div class="msg ${role}">
        <div class="msgHead"><span>${role === "user" ? "You" : escape(m.agent?.name ?? "ClawCode")}</span>
        <span class="muted">${m.time?.created ? new Date(m.time.created).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""}</span></div>
        ${body}</div>`;
    })
    .join("");
  box.querySelectorAll("button[data-voice-toggle]").forEach((btn) => {
    btn.onclick = () => {
      const original = btn.parentElement?.querySelector(".voiceOriginal");
      if (!original) return;
      original.hidden = !original.hidden;
      btn.classList.toggle("active", !original.hidden);
    };
  });
  if (stick) box.scrollTop = box.scrollHeight;
}

async function refreshMessages(force) {
  if (!state.current) return;
  try {
    const data = (await (await api(`/session/${state.current}/message`)).json()).data ?? [];
    const changed = data.length !== state.messages.length || JSON.stringify(data.at(-1)) !== JSON.stringify(state.messages.at(-1));
    state.messages = data;
    if (changed || force) render();

    const session = state.sessions.find((s) => s.id === state.current);
    if (session) {
      $("chip-model").textContent = `Model ${session.model?.modelID ?? session.model?.id ?? "–"}`;
      const t = session.tokens ?? {};
      $("chip-tokens").textContent = `Context ${fmtNum(t.input)} in / ${fmtNum(t.output)} out`;
      $("session-title").textContent = session.title || session.location?.directory || session.id;
      $("session-meta").textContent = `${session.location?.directory ?? ""} · ${timeAgo(session.time?.updated)}`;
    }
  } catch {}
}

/* ---------- Permissions ---------- */

async function loadPermissions() {
  if (!state.current) return;
  let list = [];
  try {
    list = (await (await api(`/session/${state.current}/permission`)).json()).data ?? [];
  } catch {}
  state.permissions = list;
  renderPermissions();
}

function renderPermissions() {
  const box = $("permissions");
  if (!state.permissions.length) {
    box.innerHTML = "";
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = state.permissions
    .map(
      (p) => `<div class="perm">
        <div class="permHead"><strong>${escape(p.action)}</strong>
        <span class="muted">${escape((p.resources || []).join(", ").slice(0, 160))}</span></div>
        ${p.message ? `<p class="muted">${escape(p.message)}</p>` : ""}
        <div class="permBtns">
          <button data-req="${escape(p.id)}" data-dec="once">Allow</button>
          <button data-req="${escape(p.id)}" data-dec="always" class="ghost">Always</button>
          <button data-req="${escape(p.id)}" data-dec="reject" class="danger">Reject</button>
        </div>
      </div>`,
    )
    .join("");
  box.querySelectorAll("button[data-req]").forEach((btn) => {
    btn.onclick = () => replyPermission(btn.dataset.req, btn.dataset.dec);
  });
}

async function replyPermission(id, decision) {
  try {
    await api(`/session/${state.current}/permission/${id}/reply`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
  } catch (err) {
    console.warn(err);
  }
  await loadPermissions();
}

/* ---------- Open session, live stream ---------- */

async function openSession(id) {
  state.current = id;
  document.querySelectorAll(".session").forEach((el, i) => {
    el.classList.toggle("active", state.sessions[i]?.id === id);
  });
  $("input").disabled = false;
  $("send").disabled = false;
  state.messages = [];
  await refreshMessages(true);
  await loadPermissions();
  refreshCount(state.sessions.find((s) => s.id === id) ?? null);
  connectStream();
}

function connectStream() {
  if (state.stream) state.stream.close();
  try {
    const es = new EventSource("/rpc/event");
    let timer = null;
    es.onmessage = (ev) => {
      if (!state.current) return;
      if (!ev.data.includes(state.current)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        refreshMessages(false);
        loadPermissions();
        loadSessions();
      }, 400);
    };
    es.onerror = () => {};
    state.stream = es;
  } catch {}
}

/* ---------- Send ---------- */

async function newSession() {
  try {
    const created = (await (await api("/session", { method: "POST", body: JSON.stringify({}) })).json()).data;
    if (created?.id) {
      // A new session starts on the app's default model.
      const model = splitModel(DEFAULT_MODEL);
      await api(`/session/${created.id}/model`, {
        method: "POST",
        body: JSON.stringify({ model }),
      }).catch(() => {});
    }
    await loadSessions();
    if (created?.id) openSession(created.id);
    $("input").focus();
  } catch (err) {
    alert("Could not create session: " + err);
  }
}

function startRename(li, session) {
  if (li.querySelector("input")) return;
  const title = (session.title || session.location?.directory || session.id).split("/").pop();
  const input = document.createElement("input");
  input.className = "sRename";
  input.value = title;
  const label = li.querySelector(".sTitle");
  label.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    if (save && value && value !== title) {
      try {
        await api(`/session/${session.id}`, { method: "PATCH", body: JSON.stringify({ title: value }) });
        document.dispatchEvent(new CustomEvent("clawcode:changed"));
      } catch (err) {
        alert("Rename failed: " + err);
      }
    }
    await loadSessions();
    if (save && state.current === session.id) await refreshMessages(true);
  };

  input.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  };
  input.onblur = () => finish(true);
}

async function archiveSession(session) {
  try {
    await api(`/session/${session.id}`, { method: "PATCH", body: JSON.stringify({ archived: true }) });
    if (state.current === session.id) {
      state.current = null;
      state.messages = [];
    }
    await loadSessions();
    const next = state.sessions[0];
    if (!state.current && next) openSession(next.id);
  } catch (err) {
    alert("Archive failed: " + err);
  }
}

const pendingFiles = [];

async function send(text) {
  if (!state.current) return;
  if (!text.trim() && !pendingFiles.length) return;
  const files = pendingFiles.splice(0).map((f) => ({ uri: f.uri, name: f.name }));
  renderAttachments();
  $("input").value = "";
  $("send").disabled = true;
  try {
    await api(`/session/${state.current}/prompt`, {
      method: "POST",
      body: JSON.stringify(files.length ? { text, files } : { text }),
    });
    await refreshMessages(false);
  } catch (err) {
    alert("Sending failed: " + err);
    pendingFiles.push(...files.map((f) => ({ uri: f.uri, name: f.name })));
    renderAttachments();
  } finally {
    $("send").disabled = false;
  }
}

function renderAttachments() {
  const box = $("attachments");
  if (!box) return;
  box.hidden = pendingFiles.length === 0;
  box.innerHTML = pendingFiles
    .map(
      (f, i) => `<span class="attachChip">
        ${escape(f.name)}${
          f.size ? ` <span class="muted">${f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(0)} KB`}</span>` : ""
        }
        <button type="button" data-remove="${i}" title="Remove">✕</button>
      </span>`,
    )
    .join("");
  box.querySelectorAll("button[data-remove]").forEach((btn) => {
    btn.onclick = () => {
      pendingFiles.splice(Number(btn.dataset.remove), 1);
      renderAttachments();
    };
  });
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, size: file.size, uri: String(reader.result) });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

$("attach").onclick = () => $("attach-input").click();
$("attach-input").onchange = async (event) => {
  for (const file of event.target.files ?? []) {
    if (pendingFiles.length >= 10) break;
    try {
      pendingFiles.push(await readFile(file));
    } catch {}
  }
  event.target.value = "";
  renderAttachments();
};

$("chip-model").onclick = (event) => {
  const session = state.sessions.find((s) => s.id === state.current) ?? null;
  openModelPicker(session, event.currentTarget);
};

$("open-terminal").onclick = () => {
  const session = state.sessions.find((s) => s.id === state.current) ?? null;
  openTerminal(session);
};

$("open-changes").onclick = () => {
  const session = state.sessions.find((s) => s.id === state.current) ?? null;
  openChanges(session);
};

$("open-settings").onclick = () => {
  const session = state.sessions.find((s) => s.id === state.current) ?? null;
  openSettings(session);
};

document.addEventListener("clawcode:changed", () => {
  invalidateModels();
  state.sessions = [];
  loadSessions();
  refreshMessages(true);
});

$("new-session").onclick = newSession;
$("composer").onsubmit = (e) => {
  e.preventDefault();
  send($("input").value);
};
$("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send($("input").value);
  }
});

/* ---------- Update channel ---------- */

async function checkUpdate(force = false) {
  let info;
  try {
    const res = await fetch(`/api/update${force ? "?force=1" : ""}`);
    if (!res.ok) return; // web frontend without the desktop updater
    info = await res.json();
  } catch {
    return;
  }
  const btn = $("update-btn");
  if (!btn) return;
  if (!info.available) {
    btn.hidden = true;
    if (info.status === "error" && force) {
      btn.hidden = false;
      btn.textContent = "Update check failed";
      btn.title = info.message ?? "";
    }
    return;
  }
  btn.hidden = false;
  btn.textContent = `Update ${info.latest}`;
  btn.title = `${info.deltaPossible ? "Delta download" : "Full download"} · ${Math.round((info.size ?? 0) / 1024 / 1024)} MB`;
  btn.onclick = () => runUpdate(info, btn);
}

async function runUpdate(info, btn) {
  btn.disabled = true;
  btn.textContent = "Starting …";
  const applying = fetch("/api/update/apply", { method: "POST" }).catch(() => null);

  const poll = setInterval(async () => {
    try {
      const status = await (await fetch("/api/update/status")).json();
      if (status.status === "downloading") btn.textContent = `${Math.round(status.progress)}%`;
      else if (status.status === "verifying") btn.textContent = "Checking …";
      else if (status.status === "ready") btn.textContent = "Restart";
      else if (status.status === "error") btn.textContent = "Failed";
    } catch {}
  }, 700);

  const result = await (await applying)?.json().catch(() => null);
  clearInterval(poll);

  if (!result?.ok) {
    btn.disabled = false;
    btn.textContent = "Update failed";
    btn.title = result?.error ?? "unknown error";
    return;
  }

  btn.textContent = "Restart";
  btn.disabled = false;
  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = "Restarting …";
    await fetch("/api/update/install", { method: "POST" }).catch(() => null);
    await fetch("/api/update/relaunch", { method: "POST" }).catch(() => null);
  };
}

$("session-search").addEventListener("input", () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(() => loadSessions(), 250);
});

loadStatus();
loadSessions();
checkUpdate();
setInterval(() => checkUpdate(), 6 * 60 * 60 * 1000);
setInterval(loadSessions, 20000);
setInterval(() => refreshMessages(false), 8000);
setInterval(loadPermissions, 6000);
