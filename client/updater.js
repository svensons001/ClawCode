// Update channel for the ClawCode AppImage.
//
// The channel is a manifest published with every release:
//   https://github.com/svensons001/ClawCode/releases/latest/download/latest.json
// It names the version, the asset, its sha256 and a .zsync file. When zsync is
// installed the update downloads only the blocks that changed; otherwise the
// whole AppImage is fetched. Either way the result is verified against sha256 and
// swapped in atomically, so the next start runs the new version.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, execFileSync } = require("node:child_process");

const MANIFEST_URL =
  process.env.CLAWCODE_UPDATE_URL ??
  "https://github.com/svensons001/ClawCode/releases/latest/download/latest.json";

const INSTALL_DIR = path.join(os.homedir(), "AppImages", "clawcode");
const INSTALL_PATH = path.join(INSTALL_DIR, "ClawCode.AppImage");
const WORK_DIR = path.join(os.homedir(), ".local", "share", "clawcode", "updates");

const state = {
  checkedAt: 0,
  manifest: null,
  status: "idle", // idle | checking | downloading | verifying | ready | error
  progress: 0,
  message: "",
  downloadedPath: null,
};

const currentAppImage = () => process.env.APPIMAGE || null;

function parseVersion(text) {
  const match = String(text ?? "").match(/(\d+)\.(\d+)\.(\d+)/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function isNewer(candidate, current) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function hasZsync() {
  try {
    execFileSync("zsync", ["-V"], { stdio: "ignore" });
    return true;
  } catch {
    try {
      execFileSync("which", ["zsync"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  }
}

/** Ask the channel what the newest version is. Cached for ten minutes. */
async function checkForUpdate({ currentVersion, force = false } = {}) {
  if (!force && Date.now() - state.checkedAt < 10 * 60 * 1000 && state.manifest) {
    return describe(currentVersion);
  }
  state.status = "checking";
  state.message = "";
  try {
    const response = await fetch(MANIFEST_URL, { headers: { "cache-control": "no-cache" } });
    if (!response.ok) throw new Error(`channel answered ${response.status}`);
    const manifest = await response.json();
    state.manifest = manifest;
    state.checkedAt = Date.now();
    state.status = "idle";
  } catch (error) {
    state.status = "error";
    state.message = String(error?.message ?? error);
  }
  return describe(currentVersion);
}

function describe(currentVersion) {
  const manifest = state.manifest;
  const available = Boolean(manifest && manifest.version && isNewer(manifest.version, currentVersion));
  return {
    status: state.status,
    message: state.message,
    current: currentVersion,
    latest: manifest?.version ?? null,
    available,
    notes: manifest?.notes ?? "",
    size: manifest?.size ?? 0,
    zsync: Boolean(manifest?.zsync),
    deltaPossible: Boolean(manifest?.zsync) && hasZsync() && Boolean(currentAppImage()),
    appImage: currentAppImage(),
    installPath: INSTALL_PATH,
    progress: state.progress,
  };
}

/** Whole-file download with curl, which follows GitHub's redirects. */
function downloadFull(manifest, target, partial) {
  return new Promise((resolve, reject) => {
    const child = spawn("curl", ["-fL", "--retry", "3", "-o", partial, manifest.url], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    child.stderr.on("data", (chunk) => {
      state.message = chunk.toString().slice(0, 120);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`curl exit ${code}`));
      fs.renameSync(partial, target);
      resolve();
    });
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

/** Download (delta when possible) and verify. Leaves the file next to the install path. */
async function applyUpdate() {
  const manifest = state.manifest;
  if (!manifest) throw new Error("no manifest - check first");
  const current = currentAppImage();
  fs.mkdirSync(WORK_DIR, { recursive: true });
  fs.mkdirSync(INSTALL_DIR, { recursive: true });

  const target = path.join(WORK_DIR, `ClawCode-${manifest.version}.AppImage`);
  const partial = `${target}.part`;
  state.status = "downloading";
  state.progress = 0;

  let useDelta = Boolean(manifest.zsync) && hasZsync() && current;

  try {
    if (useDelta) {
      // zsync compares against the running AppImage and fetches only new blocks.
      await new Promise((resolve, reject) => {
        // zsync takes the control file as the URL argument and reads the running
        // AppImage as the seed; it then fetches only the blocks that differ.
        const child = spawn("zsync", ["-i", current, "-o", target, manifest.zsync], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        let seen = "";
        child.stdout.on("data", (chunk) => {
          seen += chunk.toString();
          const match = seen.match(/(\d+(?:\.\d+)?)%/g);
          if (match) state.progress = Number(match[match.length - 1].replace("%", ""));
          state.message = `delta ${state.progress.toFixed(0)}%`;
        });
        child.stderr.on("data", (chunk) => {
          state.message = chunk.toString().slice(0, 120);
        });
        child.on("error", reject);
        child.on("close", (code) => {
          if (code === 0) return resolve();
          fs.rmSync(`${target}.part`, { force: true });
          reject(new Error(`zsync exit ${code}`));
        });
      }).catch((error) => {
        // GitHub answers its asset URLs with a redirect, which zsync does not
        // follow, so a delta can fail on infrastructure. Fall back to the full
        // download instead of failing the update.
        state.message = `delta not possible (${String(error?.message ?? error).slice(0, 60)}) - full download`;
        useDelta = false;
        return downloadFull(manifest, target, partial);
      });
    } else {
      await downloadFull(manifest, target, partial);
    }

    state.status = "verifying";
    state.message = "checking the checksum";
    const digest = await sha256File(target);
    if (manifest.sha256 && digest !== manifest.sha256) {
      fs.rmSync(target, { force: true });
      throw new Error(`checksum mismatch (${digest.slice(0, 12)}…)`);
    }

    fs.chmodSync(target, 0o755);
    state.status = "ready";
    state.progress = 100;
    state.message = `${manifest.version} ready`;
    state.downloadedPath = target;
    return { ok: true, path: target, version: manifest.version, delta: useDelta };
  } catch (error) {
    state.status = "error";
    state.message = String(error?.message ?? error);
    state.progress = 0;
    return { ok: false, error: state.message };
  }
}

/**
 * Swap the downloaded file into the install path. Renaming over a running
 * AppImage is fine: the process keeps its own inode, the next start sees the new
 * file. The callers then relaunch.
 */
function installUpdate() {
  const downloaded = state.downloadedPath;
  if (!downloaded || !fs.existsSync(downloaded)) return { ok: false, error: "nothing downloaded" };
  try {
    fs.mkdirSync(INSTALL_DIR, { recursive: true });
    fs.renameSync(downloaded, `${INSTALL_PATH}.tmp`);
    fs.renameSync(`${INSTALL_PATH}.tmp`, INSTALL_PATH);
    state.downloadedPath = null;
    return { ok: true, path: INSTALL_PATH };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** Start the freshly installed AppImage and let the caller quit. */
function relaunch() {
  const target = fs.existsSync(INSTALL_PATH) ? INSTALL_PATH : currentAppImage();
  if (!target) return { ok: false, error: "no AppImage to start" };
  try {
    const child = spawn(target, [], { detached: true, stdio: "ignore" });
    child.unref();
    return { ok: true, started: target };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

function snapshot() {
  return { ...state, manifest: state.manifest ? { version: state.manifest.version } : null };
}

module.exports = { checkForUpdate, applyUpdate, installUpdate, relaunch, snapshot, describe, isNewer };
