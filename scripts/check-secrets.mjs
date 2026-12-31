// Secret gate for uploads. Run before every commit that leaves the machine and
// before every release asset:
//
//   node scripts/check-secrets.mjs                 # tracked files
//   node scripts/check-secrets.mjs --app dist/x.AppImage
//
// Exit code 1 means: do not upload. Findings are printed with file and line, but
// never with the secret itself - only a masked prefix.

import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, extname, resolve } from "node:path";

const PATTERNS = [
  { name: "provider key (sk-sp-, Alibaba/Qwen style)", re: /sk-sp-[A-Za-z0-9._-]{8,}/ },
  { name: "provider key (sk-or-v1-, OpenRouter)", re: /sk-or-v1-[A-Za-z0-9]{16,}/ },
  { name: "provider key (generic sk-)", re: /sk-(?:proj-|ant-)?[A-Za-z0-9_-]{32,}/ },
  { name: "provider key (gsk_, Groq)", re: /gsk_[A-Za-z0-9]{32,}/ },
  { name: "provider key (hf_, Hugging Face)", re: /hf_[A-Za-z0-9]{30,}/ },
  { name: "provider key (xai-)", re: /xai-[A-Za-z0-9]{32,}/ },
  { name: "provider key (Google API)", re: /AIza[0-9A-Za-z_-]{35}/ },
  { name: "GitHub token", re: /gh[pousr]_[A-Za-z0-9]{30,}/ },

  { name: "bearer token in a request", re: /Bearer\s+[A-Za-z0-9._-]{30,}/ },
];

// Test fixtures across the upstream tree carry obviously fake keys.
const ALLOW = [
  /\/test\//,
  /\/tests\//,
  /fixtures?\//,
  /redaction/,
  /\.test\.[cm]?[jt]s$/,
  /secret\.(?:rs|ts)$/,
  /parity\/scenarios\//,
  /check-secrets\.mjs$/,
];

const SKIP_DIR = new Set([".git", "node_modules", "dist", "engine", "squashfs-root"]);
const TEXT_EXT = new Set([
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".jsonc", ".md", ".txt",
  ".yml", ".yaml", ".sh", ".toml", ".html", ".css", ".env", ".ini", ".conf", "",
]);

const masked = (secret) => secret.slice(0, 6) + "…" + secret.slice(-2);

/** The keys this machine actually holds, read from the local engine. */
const KNOWN_KEYS = [];

async function loadKnownKeys(findingNote) {
  const passwordFile = join(homedir(), ".config", "clawcode", "server-password");
  // The shell may carry OPENCODE_PASSWORD for another engine (the app sets it),
  // so the ClawCode password file wins and the environment is the fallback.
  const candidates = [];
  if (existsSync(passwordFile)) candidates.push(readFileSync(passwordFile, "utf8").trim());
  if (process.env.OPENCODE_PASSWORD) candidates.push(process.env.OPENCODE_PASSWORD);

  let json = null;
  let lastStatus = 0;
  for (const password of [...new Set(candidates)].filter(Boolean)) {
    const auth = "Basic " + Buffer.from(`opencode:${password}`).toString("base64");
    try {
      const res = await fetch("http://127.0.0.1:4399/api/credential", { headers: { authorization: auth } });
      lastStatus = res.status;
      if (res.ok) {
        json = await res.json();
        break;
      }
    } catch (error) {
      findingNote.push(`Engine nicht erreichbar (${String(error).slice(0, 60)}) - Schluesselvergleich uebersprungen`);
      return 0;
    }
  }

  if (!json) {
    findingNote.push(`Engine antwortet ${lastStatus} - Schluesselvergleich uebersprungen`);
    return 0;
  }
  try {
    for (const item of json?.data ?? []) {
      const key = item?.value?.key;
      if (typeof key === "string" && key.length >= 20) KNOWN_KEYS.push(key);
      const token = item?.value?.token;
      if (typeof token === "string" && token.length >= 20) KNOWN_KEYS.push(token);
    }
    return KNOWN_KEYS.length;
  } catch (error) {
    findingNote.push(`Engine nicht erreichbar (${String(error).slice(0, 60)}) - Schluesselvergleich uebersprungen`);
    return 0;
  }
}

function scanKnown(text, label, findings) {
  if (!KNOWN_KEYS.length) return;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const key of KNOWN_KEYS) {
      if (lines[i].includes(key)) {
        findings.push({ label, line: i + 1, name: "ein bekannter Provider-Schluessel dieser Maschine", sample: masked(key) });
      }
    }
  }
}

// A real private key is the header plus a base64 body. A regex that mentions the
// header for redaction purposes has no body and must not trigger.
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----\r?\n(?:[A-Za-z0-9+/=]{20,}\r?\n){2,}/;

function scanText(text, label, findings) {
  const lines = text.split("\n");
  scanKnown(text, label, findings);
  const block = text.match(PRIVATE_KEY_BLOCK);
  if (block) {
    findings.push({
      label,
      line: text.slice(0, block.index).split("\n").length,
      name: "private key block",
      sample: "-----BEGIN …--",
    });
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 20) continue;
    for (const { name, re } of PATTERNS) {
      const match = line.match(re);
      if (match) findings.push({ label, line: i + 1, name, sample: masked(match[0]) });
    }
  }
}

function walk(dir, out, root) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIR.has(entry)) continue;
    const full = join(dir, entry);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      walk(full, out, root);
      continue;
    }
    if (stat.size > 4_000_000) continue;
    out.push(relative(root, full));
  }
}

function trackedFiles() {
  try {
    const out = execFileSync("git", ["ls-files"], { encoding: "utf8" });
    return out.split("\n").filter(Boolean);
  } catch {
    return null;
  }
}

function scanRepo(findings) {
  const root = process.cwd();
  const tracked = trackedFiles();
  const files = tracked ?? (() => {
    const list = [];
    walk(root, list, root);
    return list;
  })();

  for (const file of files) {
    if (ALLOW.some((re) => re.test(file))) continue;
    if (SKIP_DIR.has(file.split("/")[0])) continue;
    const ext = extname(file);
    if (!TEXT_EXT.has(ext) && ext !== "") continue;
    let text;
    try {
      if (statSync(join(root, file)).size > 4_000_000) continue;
      text = readFileSync(join(root, file), "utf8");
    } catch {
      continue;
    }
    if (text.includes("\u0000")) continue;
    scanText(text, file, findings);
  }
  return files.length;
}

function scanAppImage(appInput, findings) {
  // execFileSync runs with the scratch directory as cwd, so the path must be absolute.
  const app = resolve(appInput);
  const work = mkdtempSync(join(tmpdir(), "clawcode-secretcheck-"));
  try {
    execFileSync(app, ["--appimage-extract", "resources/web/*"], { cwd: work, stdio: "ignore" });
    execFileSync(app, ["--appimage-extract", "resources/app.asar"], { cwd: work, stdio: "ignore" });
    const base = join(work, "squashfs-root", "resources");
    if (!existsSync(base)) return 0;
    let count = 0;
    const web = join(base, "web");
    if (existsSync(web)) {
      for (const entry of readdirSync(web)) {
        const full = join(web, entry);
        if (!statSync(full).isFile()) continue;
        if (statSync(full).size > 4_000_000) continue;
        let text;
        try {
          text = readFileSync(full, "utf8");
        } catch {
          continue;
        }
        scanText(text, `appimage:web/${entry}`, findings);
        count++;
      }
    }
    const asar = join(base, "app.asar");
    if (existsSync(asar)) {
      // The asar is a concatenation of the client files; scan it as one text.
      const text = readFileSync(asar).toString("latin1");
      scanText(text, "appimage:app.asar", findings);
      count++;
    }
    return count;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const findings = [];
const notes = [];
let scanned = 0;

if (!args.includes("--no-engine")) {
  const known = await loadKnownKeys(notes);
  if (known) console.log(`Schluesselvergleich aktiv: ${known} Schluessel aus der Engine.`);
}
for (const note of notes) console.log(`Hinweis: ${note}`);

scanned += scanRepo(findings);

const appIndex = args.indexOf("--app");
if (appIndex !== -1) {
  const app = args[appIndex + 1];
  if (!app || !existsSync(app)) {
    console.error(`AppImage nicht gefunden: ${app}`);
    process.exit(2);
  }
  scanned += scanAppImage(app, findings);
}

if (findings.length) {
  console.error(`\nGESPERRT: ${findings.length} verdaechtige Stelle(n) gefunden.\n`);
  for (const f of findings) {
    console.error(`  ${f.label}:${f.line}  ${f.name}  (${f.sample})`);
  }
  console.error("\nKein Upload, bis das entfernt ist.\n");
  process.exit(1);
}

console.log(`Sauber: ${scanned} Datei(en) geprueft, kein Schluessel gefunden.`);
