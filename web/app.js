const $ = (id) => document.getElementById(id);

function age(iso) {
  if (!iso) return "–";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `vor ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 36) return `vor ${hours} h`;
  return `vor ${Math.round(hours / 24)} Tagen`;
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value ?? "–";
}

async function load() {
  let data;
  try {
    const res = await fetch("/api/status", { cache: "no-store" });
    data = await res.json();
  } catch (err) {
    setText("commit-subject", "Status nicht erreichbar");
    return;
  }

  const c = data.commit ?? {};
  const s = data.sync ?? {};

  setText("chip-version", `Version ${c.short ?? "?"}`);
  setText("chip-branch", `Branch ${data.branch ?? "?"}`);
  const syncChip = $("chip-sync");
  if (syncChip) {
    syncChip.textContent = s.found ? `Sync ${age(s.date)}` : "Sync unbekannt";
    syncChip.classList.add(s.found ? "ok" : "warn");
  }

  setText("commit-subject", c.subject ?? "–");
  setText("commit-sha", c.short ?? "–");
  setText("commit-date", c.date ? new Date(c.date).toLocaleString("de-DE") : "–");
  setText("commit-author", c.author ?? "–");

  const syncTitle = !s.found ? "noch kein Merge aus opencode gefunden" : /opencode/.test(s.subject) ? "Übernahme aus opencode (Branch dev)" : s.subject;
  setText("sync-subject", syncTitle);
  setText("sync-age", s.found ? age(s.date) : "–");

  const sys = data.system ?? {};
  setText("sys-host", sys.host ?? "–");
  setText("sys-os", sys.os ?? "–");
  setText("sys-kernel", sys.kernel ?? "–");
  setText("sys-bun", sys.bun ?? "–");
  setText("sys-disk", sys.disk ?? "–");
  setText("sys-uptime", sys.uptime ?? "–");

  const stamp = data.generatedAt ? new Date(data.generatedAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "";
  setText("footer-info", `ClawCode Webfrontend · Stand ${c.short ?? "?"} · aktualisiert ${stamp}`);
}

load();
setInterval(load, 60000);
