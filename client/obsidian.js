// Obsidian: one Markdown folder the app can read and write. The settings panel
// shows what is in it and appends to today's note; nothing here talks to the
// Obsidian app itself, because a vault is just files.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SETTINGS_FILE = path.join(os.homedir(), ".config", "clawcode", "obsidian.json");

const DEFAULTS = {
  vault: "",
  dailyFolder: "Journal",
  noteLimit: 12,
};

/** Places a vault usually lives, in the order worth trying. */
function candidates(home = os.homedir()) {
  return [
    path.join(home, "Obsidian", "OpenClaw-Memory"), // Clowys vault over sshfs
    path.join(home, "Obsidian"),
    path.join(home, "Documents", "Obsidian"),
    path.join(home, "Dokumente", "Obsidian"),
    path.join(home, ".openclaw", "workspace"),
  ];
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    return { ...DEFAULTS, ...raw };
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2) + "\n", { mode: 0o644 });
  return next;
}

function isVault(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** The configured vault, or the first candidate that exists. */
function resolveVault(settings = loadSettings()) {
  const wanted = String(settings.vault || "").trim();
  if (wanted && isVault(wanted)) return wanted;
  for (const dir of candidates()) if (isVault(dir)) return dir;
  return "";
}

function dailyNotePath(vault, folder, date) {
  const day = date ?? new Date().toISOString().slice(0, 10);
  return path.join(vault, String(folder || "Journal"), `${day}.md`);
}

function clock(now) {
  const d = now ?? new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * Appends one bullet to a daily note. Kept pure so the file format can be tested:
 * a new note starts with a heading and the date, an existing one just gets the line.
 */
function appendEntry(existing, text, now) {
  const line = `- ${clock(now)} ${String(text).trim()}`;
  const body = String(existing ?? "");
  if (!body.trim()) {
    const day = (now ?? new Date()).toISOString().slice(0, 10);
    return `# ${day}\n\n${line}\n`;
  }
  return body.replace(/\s*$/u, "\n") + line + "\n";
}

/** Notes in the vault, newest first, without walking into `.obsidian`. */
function listNotes(vault, limit = DEFAULTS.noteLimit) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 3 || found.length > 400) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!entry.name.endsWith(".md")) continue;
      try {
        const stat = fs.statSync(full);
        found.push({ file: path.relative(vault, full), title: entry.name.replace(/\.md$/u, ""), mtime: stat.mtimeMs });
      } catch {}
    }
  };
  walk(vault, 0);
  found.sort((a, b) => b.mtime - a.mtime);
  return found.slice(0, limit);
}

function status() {
  const settings = loadSettings();
  const vault = resolveVault(settings);
  const available = candidates().filter(isVault);
  if (!vault) {
    return { ...settings, vault: "", available, exists: false, notes: 0, recent: [], writable: false };
  }
  let writable = false;
  try {
    fs.accessSync(vault, fs.constants.W_OK);
    writable = true;
  } catch {}
  const recent = listNotes(vault, settings.noteLimit);
  const today = dailyNotePath(vault, settings.dailyFolder);
  return {
    ...settings,
    vault,
    available,
    exists: true,
    writable,
    notes: countNotes(vault),
    recent,
    daily: { path: today, exists: fs.existsSync(today) },
  };
}

function countNotes(vault) {
  let count = 0;
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), depth + 1);
      else if (entry.name.endsWith(".md")) count += 1;
    }
  };
  walk(vault, 0);
  return count;
}

/** Appends to today's note (or the given day) and returns the file that changed. */
function appendToDaily(text, options = {}) {
  const settings = loadSettings();
  const vault = resolveVault(settings);
  if (!vault) throw new Error("no vault configured");
  const body = String(text || "").trim();
  if (!body) throw new Error("text required");
  const file = dailyNotePath(vault, settings.dailyFolder, options.date);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, appendEntry(existing, body, options.now), { mode: 0o644 });
  return { file, vault };
}

module.exports = {
  DEFAULTS,
  SETTINGS_FILE,
  candidates,
  loadSettings,
  saveSettings,
  resolveVault,
  dailyNotePath,
  appendEntry,
  listNotes,
  countNotes,
  status,
  appendToDaily,
};
