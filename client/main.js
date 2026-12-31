// ClawCode Client – Electron-Hülle um das Cowork-Frontend.
//
// Startet (falls nötig) die ClawCode-Engine als Backend, liefert die
// Oberfläche lokal aus und öffnet sie in einem Fenster.

const { app, BrowserWindow, shell, dialog } = require("electron");
const { spawn, execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startServer } = require("./server.js");

const ENGINE_PORT = 4399;
const ENGINE_BIN = process.env.CLAWCODE_BIN || "clawcode";

let win = null;
let engine = null;
let localServer = null;

function password() {
  const dir = path.join(os.homedir(), ".config", "clawcode");
  const file = path.join(dir, "server-password");
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, crypto.randomBytes(32).toString("base64"), { mode: 0o600 });
  }
  return fs.readFileSync(file, "utf8").trim();
}

async function engineAlive(pw) {
  try {
    const res = await fetch(`http://127.0.0.1:${ENGINE_PORT}/api/info`, {
      headers: { authorization: "Basic " + Buffer.from(`opencode:${pw}`).toString("base64") },
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureEngine(pw) {
  if (await engineAlive(pw)) return { spawned: false };

  try {
    execFileSync(ENGINE_BIN, ["--version"], { stdio: "ignore" });
  } catch {
    return { spawned: false, missing: true };
  }

  engine = spawn(ENGINE_BIN, ["serve", "--hostname", "127.0.0.1", "--port", String(ENGINE_PORT)], {
    env: { ...process.env, OPENCODE_PASSWORD: pw },
    stdio: "ignore",
    detached: false,
  });

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 400));
    if (await engineAlive(pw)) return { spawned: true };
  }
  return { spawned: true, failed: true };
}

function webDir() {
  // In der AppImage liegen die Dateien unter resources/web, im Repo unter ../web
  const packaged = path.join(process.resourcesPath, "web");
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "web");
}

async function boot() {
  const pw = password();
  const status = await ensureEngine(pw);

  if (status.missing || status.failed) {
    const hint = status.missing
      ? `Die Engine "${ENGINE_BIN}" wurde nicht gefunden. Bitte ClawCode installieren oder CLAWCODE_BIN setzen.`
      : `Die Engine antwortet nicht auf 127.0.0.1:${ENGINE_PORT}.`;
    dialog.showErrorBox("ClawCode – Engine nicht erreichbar", hint);
    app.quit();
    return;
  }

  const meta = () => ({
    generatedAt: new Date().toISOString(),
    app: app.getVersion(),
    engine: { url: `http://127.0.0.1:${ENGINE_PORT}`, spawned: status.spawned },
    platform: { os: `${os.type()} ${os.release()}`, host: os.hostname() },
  });

  const started = await startServer({
    webDir: webDir(),
    upstream: `http://127.0.0.1:${ENGINE_PORT}`,
    password: pw,
    meta,
  });
  localServer = started.server;

  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0b1220",
    title: "ClawCode feat. by opencode",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  console.log(`[clawcode] Oberfläche: http://127.0.0.1:${started.port}/`);
  console.log(`[clawcode] Engine: ${await engineAlive(pw) ? "erreichbar" : "nicht erreichbar"} (selbst gestartet: ${status.spawned})`);
  win.setMenuBarVisibility(false);
  win.loadURL(`http://127.0.0.1:${started.port}/`);

  // externe Links im Systembrowser öffnen
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  win.on("closed", () => {
    win = null;
  });
}

app.whenReady().then(boot);

app.on("window-all-closed", () => {
  if (localServer) localServer.close();
  if (engine) {
    try {
      engine.kill();
    } catch {}
  }
  app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) boot();
});
