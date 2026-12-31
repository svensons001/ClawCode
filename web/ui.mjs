// Shared helpers for the UI modules: DOM lookup, fetch wrappers and formatting.
// Kept dependency-free and side-effect-free so any module can import it.

export const $ = (id) => document.getElementById(id);

const JSON_HEADERS = { "content-type": "application/json" };

/** Fetch through the server proxy (/rpc -> engine). */
export async function api(path, init) {
  return fetch(`/rpc${path}`, { ...init, headers: { ...JSON_HEADERS, ...(init?.headers || {}) } });
}

export async function getJson(path) {
  const res = await api(path);
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 140)}`);
  return text ? JSON.parse(text) : {};
}

export async function postJson(path, body, method = "POST") {
  const res = await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 140)}`);
  return text ? JSON.parse(text) : {};
}

/** HTML-escape for template strings. */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

export { esc as escape };

/** 1234 -> 1.2k */
export function fmtNum(n) {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0);
}

/** "3 min ago" from an epoch in ms. */
export function timeAgo(ms, now = Date.now()) {
  if (!ms) return "";
  const mins = Math.round((now - ms) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 36) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** Model ref ("provider/modelID") from an engine model record. */
export function modelKey(model) {
  return `${model.providerID}/${model.modelID}`;
}

/**
 * Model catalogs are per location: a session in /tmp knows no models, and a
 * provider that just got a key is only visible after a reload. So this tries the
 * session directory, then the default location, then the home directory.
 */
export async function fetchModels(directory) {
  const tries = [];
  if (directory) tries.push(`?directory=${encodeURIComponent(directory)}`);
  tries.push("");
  const home = globalThis.__clawcodeHome;
  if (home && home !== directory) tries.push(`?directory=${encodeURIComponent(home)}`);

  for (const query of tries) {
    try {
      const res = await api(`/model${query}`);
      if (!res.ok) continue;
      const list = (await res.json()).data ?? [];
      if (list.length) return list;
    } catch {}
  }
  return [];
}
