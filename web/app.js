const $ = (id) => document.getElementById(id);
const api = (path, init) => fetch(`/rpc${path}`, { ...init, headers: { "content-type": "application/json", ...(init?.headers || {}) } });

const state = { sessions: [], current: null, messages: [], timer: null };

const fmtNum = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));
const escape = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function timeAgo(ms) {
  if (!ms) return "";
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return "jetzt";
  if (mins < 60) return `vor ${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 36) return `vor ${h} h`;
  return `vor ${Math.round(h / 24)} Tagen`;
}

async function loadStatus() {
  try {
    const s = await (await fetch("/api/status")).json();
    $("version").textContent = `Version ${s.commit?.short ?? "?"}`;
  } catch {}
}

async function loadSessions() {
  let data = [];
  try {
    const res = await api("/session");
    data = (await res.json()).data ?? [];
  } catch {}

  state.sessions = data.sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0));
  $("session-count").textContent = String(state.sessions.length);

  const list = $("sessions");
  list.innerHTML = "";
  for (const s of state.sessions) {
    const li = document.createElement("li");
    li.className = "session" + (state.current === s.id ? " active" : "");
    const title = s.title || s.location?.directory || s.id;
    li.innerHTML = `
      <span class="sTitle">${escape(title.split("/").pop())}</span>
      <span class="sMeta">${escape(s.model?.id ?? "")} · ${timeAgo(s.time?.updated)}</span>`;
    li.onclick = () => openSession(s.id);
    list.appendChild(li);
  }

  if (!state.current && state.sessions.length) openSession(state.sessions[0].id);
}

async function openSession(id) {
  state.current = id;
  document.querySelectorAll(".session").forEach((el, i) => {
    el.classList.toggle("active", state.sessions[i]?.id === id);
  });
  $("input").disabled = false;
  $("send").disabled = false;
  await refreshMessages(true);
  startPolling();
}

function partHtml(p) {
  if (p.type === "text") return `<div class="bubble">${escape(p.text)}</div>`;
  if (p.type === "reasoning")
    return `<details class="reasoning"><summary>Denkschritt</summary><pre>${escape(p.text)}</pre></details>`;
  if (p.type === "tool") {
    const st = p.state ?? {};
    const status = st.status ?? "?";
    const input = st.input ? JSON.stringify(st.input) : "";
    const output = st.output ? (typeof st.output === "string" ? st.output : JSON.stringify(st.output)) : "";
    return `<details class="tool ${escape(status)}">
      <summary><span class="toolName">${escape(p.name)}</span><span class="toolState">${escape(status)}</span></summary>
      ${input ? `<pre class="toolIn">${escape(input.slice(0, 1200))}</pre>` : ""}
      ${output ? `<pre class="toolOut">${escape(output.slice(0, 2000))}</pre>` : ""}
    </details>`;
  }
  if (p.type === "file" || p.type === "image") return `<div class="fileNote">📎 ${escape(p.name ?? p.path ?? p.type)}</div>`;
  return "";
}

function render() {
  const box = $("transcript");
  if (!state.messages.length) {
    box.innerHTML = `<div class="empty"><p><strong>Neue Sitzung.</strong></p><p class="muted">Schreib unten die erste Nachricht.</p></div>`;
    return;
  }
  box.innerHTML = state.messages
    .map((m) => {
      const role = m.type === "user" ? "user" : "assistant";
      const parts = Array.isArray(m.content) ? m.content : [];
      const body = parts.map(partHtml).join("");
      if (!body) return "";
      return `<div class="msg ${role}">
        <div class="msgHead"><span>${role === "user" ? "Du" : escape(m.agent?.name ?? "ClawCode")}</span>
        <span class="muted">${m.time?.created ? new Date(m.time.created).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : ""}</span></div>
        ${body}</div>`;
    })
    .join("");
  box.scrollTop = box.scrollHeight;
}

async function refreshMessages(reset) {
  if (!state.current) return;
  try {
    const res = await api(`/session/${state.current}/message`);
    const data = (await res.json()).data ?? [];
    const changed = data.length !== state.messages.length;
    state.messages = data;
    if (changed || reset) render();

    const session = state.sessions.find((s) => s.id === state.current);
    if (session) {
      $("chip-model").textContent = `Modell ${session.model?.id ?? "–"}`;
      const t = session.tokens ?? {};
      $("chip-tokens").textContent = `Kontext ${fmtNum(t.input)} rein / ${fmtNum(t.output)} raus`;
      $("session-title").textContent = session.title || session.location?.directory || session.id;
      $("session-meta").textContent = `${session.location?.directory ?? ""} · ${timeAgo(session.time?.updated)}`;
    }
  } catch (err) {
    console.warn(err);
  }
}

function startPolling() {
  clearInterval(state.timer);
  state.timer = setInterval(() => refreshMessages(false), 2500);
}

async function newSession() {
  try {
    const res = await api("/session", { method: "POST", body: JSON.stringify({}) });
    const created = (await res.json()).data;
    await loadSessions();
    if (created?.id) openSession(created.id);
    $("input").focus();
  } catch (err) {
    alert("Sitzung konnte nicht angelegt werden: " + err);
  }
}

async function send(text) {
  if (!state.current || !text.trim()) return;
  $("input").value = "";
  $("send").disabled = true;
  try {
    await api(`/session/${state.current}/prompt`, { method: "POST", body: JSON.stringify({ text }) });
    await refreshMessages(false);
  } catch (err) {
    alert("Senden fehlgeschlagen: " + err);
  } finally {
    $("send").disabled = false;
  }
}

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

loadStatus();
loadSessions();
setInterval(loadSessions, 15000);
setInterval(refreshMessages.bind(null, false), 2500);
