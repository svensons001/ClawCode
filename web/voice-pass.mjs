// Voice pass for ClawCode.
//
// The primary model does the work. When a reply is finished, a second model
// puts it into the agent's own wording. Facts, numbers, paths, commands and
// tool output must survive unchanged; everything else fails open.
//
// This module is used by both servers (Bun for the web frontend, Node inside
// the desktop client). It never talks to a provider directly: the caller hands
// in `generate`, which asks the engine's own generate endpoint, so provider
// credentials stay where they are.

import { mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const DEFAULTS = {
  // The app ships with the voice pass on and a model chosen, so a fresh install
  // reads like the agent from the first reply.
  mode: "voice",
  model: "ollama-cloud/deepseek-v4.1-flash",
  budgetMs: 12000,
  maxRewriteChars: 1500,
  maxPerRequest: 3,
};

const SETTINGS_PATH = process.env.CLAWCODE_VOICE_SETTINGS ?? join(homedir(), ".config", "clawcode", "voice.json");
const CACHE_PATH = process.env.CLAWCODE_VOICE_CACHE ?? join(homedir(), ".cache", "clawcode", "voice-cache.json");
const CACHE_LIMIT = 800;
const FAILURE_PAUSE_MS = 60_000;

const VOICE_RULES = `Rewrite the finished reply below into a plainer, shorter voice.

Rules:
- Keep every fact, number, path, command, table and tool output exactly as written.
- Add nothing: no new numbers, names, files or events.
- Rewrite, do not shorten: keep every point the draft makes, only the wording changes.
- No filler, no greetings and no closing pleasantries that the draft did not have.
- If the draft contains code, commands or tables, leave those lines untouched.
- Answer in the language of the draft.
- Return only the rewritten text, without preamble and without quotes.`;

let pausedUntil = 0;
let lastRun = { at: 0, reason: null, changed: false, model: "" };
let settingsCache = { mtimeMs: -1, value: null };
let cacheState = { loaded: false, data: {}, order: [] };

export function resetPause() {
  pausedUntil = 0;
}

export function paused(now = Date.now()) {
  return now < pausedUntil;
}

export function settingsPath() {
  return SETTINGS_PATH;
}

/** Reads ~/.config/clawcode/voice.json, re-reading when the file changes. */
export function loadSettings() {
  try {
    const stat = statSync(SETTINGS_PATH);
    if (stat.mtimeMs === settingsCache.mtimeMs && settingsCache.value) return settingsCache.value;
    const raw = JSON.parse(readFileSync(SETTINGS_PATH, "utf8"));
    const value = { ...DEFAULTS, ...raw };
    if (value.mode !== "voice") value.mode = "off";
    settingsCache = { mtimeMs: stat.mtimeMs, value };
    return value;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  let current = {};
  try {
    current = JSON.parse(readFileSync(SETTINGS_PATH, "utf8"));
  } catch {}
  const next = { ...DEFAULTS, ...current, ...patch };
  if (next.mode !== "voice") next.mode = "off";
  mkdirSync(dirname(SETTINGS_PATH), { recursive: true });
  writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2) + "\n", { mode: 0o644 });
  settingsCache = { mtimeMs: -1, value: null };
  return loadSettings();
}

export function enabled(settings = loadSettings()) {
  return settings.mode === "voice" && Boolean(String(settings.model ?? "").trim());
}

/** Why a text must stay exactly as written, or null when it may be rewritten. */
export function guardReason(text, settings = DEFAULTS) {
  const draft = String(text ?? "");
  if (!draft.trim()) return "empty";
  if (draft.length > (settings.maxRewriteChars ?? DEFAULTS.maxRewriteChars)) return "too-long";
  if (draft.includes("```")) return "code-block";
  if (/^\s*\|/m.test(draft)) return "table";
  if ((draft.match(/https?:\/\//g) ?? []).length >= 3) return "many-links";
  return null;
}

/** Numbers, links, inline code and paths that must appear in the rewrite too. */
export function protectedTokens(text) {
  const tokens = new Set();
  for (const match of String(text).match(/\d+(?:[.,]\d+)*/g) ?? []) tokens.add(match);
  for (const match of String(text).match(/https?:\/\/[^\s<>)]+/g) ?? []) tokens.add(match);
  for (const match of String(text).match(/`[^`]+`/g) ?? []) tokens.add(match);
  for (const match of String(text).match(/(?:^|\s)(?:~|\.{0,2})\/[^\s,;)]+/g) ?? []) tokens.add(match.trim());
  return [...tokens];
}

export function keepsFacts(original, rewritten) {
  const lower = rewritten.toLowerCase();
  for (const token of protectedTokens(original)) {
    if (!lower.includes(token.toLowerCase())) return false;
  }
  return true;
}

/* ---------- cache ---------- */

function loadCache() {
  if (cacheState.loaded) return cacheState;
  try {
    const raw = JSON.parse(readFileSync(CACHE_PATH, "utf8"));
    const data = raw && typeof raw.entries === "object" ? raw.entries : {};
    const order = Object.keys(raw?.order?.length ? raw.order.filter((k) => data[k]) : Object.keys(data));
    cacheState = { loaded: true, data, order };
  } catch {
    cacheState = { loaded: true, data: {}, order: [] };
  }
  return cacheState;
}

function persistCache() {
  const state = loadCache();
  try {
    mkdirSync(dirname(CACHE_PATH), { recursive: true });
    writeFileSync(CACHE_PATH, JSON.stringify({ entries: state.data, order: state.order }));
  } catch {}
}

export function cacheGet(key) {
  const state = loadCache();
  return Object.prototype.hasOwnProperty.call(state.data, key) ? state.data[key] : undefined;
}

export function cacheSet(key, value) {
  const state = loadCache();
  if (!Object.prototype.hasOwnProperty.call(state.data, key)) state.order.push(key);
  state.data[key] = value;
  while (state.order.length > CACHE_LIMIT) {
    const old = state.order.shift();
    if (old !== undefined) delete state.data[old];
  }
  persistCache();
}

export function state() {
  return {
    settings: loadSettings(),
    enabled: enabled(),
    paused: paused(),
    pausedForMs: Math.max(0, pausedUntil - Date.now()),
    cacheSize: cacheSize(),
    lastRun,
  };
}

export function cacheSize() {
  return Object.keys(loadCache().data).length;
}

/* ---------- the pass ---------- */

/**
 * Rewrites one text. Returns { text, changed, reason } and never throws:
 * every failure or unusable answer leaves the draft untouched.
 *
 * @param {{ text: string, settings: object, generate: (prompt: string) => Promise<string> }} input
 */
export async function rewrite({ text, settings = loadSettings(), generate }) {
  const draft = String(text ?? "");
  const reason = guardReason(draft, settings);
  if (reason) {
    lastRun = { at: Date.now(), reason, changed: false, model: settings.model };
    return { text: draft, changed: false, reason };
  }
  if (paused()) return { text: draft, changed: false, reason: "paused" };

  const key = `${settings.model}|${hash(draft)}`;
  const hit = cacheGet(key);
  if (typeof hit === "string") {
    lastRun = { at: Date.now(), reason: "cached", changed: hit !== draft, model: settings.model };
    return { text: hit, changed: hit !== draft, reason: "cached" };
  }

  let timer;
  try {
    const budget = Math.max(1000, Number(settings.budgetMs) || DEFAULTS.budgetMs);
    const result = await Promise.race([
      generate(`${VOICE_RULES}\n\n---\n\n${draft}`),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`budget ${budget}ms exceeded`)), budget);
      }),
    ]);

    const rewritten = String(result ?? "").trim().replace(/^["“»](.*)["“«]$/s, "$1").trim();
    if (!rewritten) {
      pausedUntil = Date.now() + FAILURE_PAUSE_MS;
      return { text: draft, changed: false, reason: "empty-answer" };
    }
    if (rewritten.length > draft.length * 1.6 + 200) return { text: draft, changed: false, reason: "grew-too-much" };
    if (!keepsFacts(draft, rewritten)) return { text: draft, changed: false, reason: "facts-changed" };

    cacheSet(key, rewritten);
    lastRun = { at: Date.now(), reason: null, changed: rewritten !== draft, model: settings.model };
    return { text: rewritten, changed: rewritten !== draft, reason: null };
  } catch (error) {
    pausedUntil = Date.now() + FAILURE_PAUSE_MS;
    const reason = String(error?.message ?? error);
    lastRun = { at: Date.now(), reason, changed: false, model: settings.model };
    return { text: draft, changed: false, reason };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Rewrites the finished assistant text parts of one API response, newest first,
 * at most `maxPerRequest` per call. Returns the number of rewritten parts.
 */
export async function rewriteMessages(messages, { settings = loadSettings(), generate, limit } = {}) {
  if (!enabled(settings)) return 0;
  const max = Math.max(1, Number(limit ?? settings.maxPerRequest ?? DEFAULTS.maxPerRequest));
  let done = 0;
  for (let i = messages.length - 1; i >= 0 && done < max; i--) {
    const message = messages[i];
    if (!message || message.type !== "assistant") continue;
    if (!message.time?.completed) continue;
    const parts = Array.isArray(message.content) ? message.content : [];
    if (parts.some((p) => p?.type === "tool" && p?.state?.status === "running")) continue;
    for (let p = parts.length - 1; p >= 0 && done < max; p--) {
      const part = parts[p];
      if (!part || part.type !== "text" || typeof part.text !== "string") continue;
      const out = await rewrite({ text: part.text, settings, generate });
      if (out.changed) {
        part.original = part.text;
        part.text = out.text;
        part.voice = true;
        done++;
      }
    }
  }
  return done;
}

function hash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}-${(h >>> 0).toString(36)}`;
}
