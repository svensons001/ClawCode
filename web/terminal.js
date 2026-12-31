// Terminal panel: a real PTY from the engine, rendered with xterm.js.
// The engine's terminal is a WebSocket; our server proxies it so the browser
// never needs the engine credentials.

const $ = (id) => document.getElementById(id);

const state = {
  open: false,
  session: null,
  ptyID: null,
  term: null,
  fit: null,
  socket: null,
  resizeObserver: null,
};

function shell() {
  let overlay = $("terminal-panel");
  if (overlay) return overlay;

  const el = document.createElement("div");
  el.id = "terminal-panel";
  el.className = "termBackdrop";
  el.hidden = true;
  el.innerHTML = `
    <section class="termPanel" role="dialog" aria-label="Terminal">
      <header class="termHead">
        <div class="termTitle">
          <h2>Terminal</h2>
          <span id="term-cwd" class="setMuted"></span>
        </div>
        <div class="termTools">
          <span id="term-status" class="setMuted"></span>
          <button id="term-restart" class="iconBtn" title="New shell">⟳</button>
          <button id="term-close" class="iconBtn" title="Close (Esc)">✕</button>
        </div>
      </header>
      <div id="term-host" class="termHost"></div>
    </section>`;
  document.body.appendChild(el);

  el.addEventListener("click", (e) => {
    if (e.target === el) closeTerminal();
  });
  $("term-close").onclick = closeTerminal;
  $("term-restart").onclick = () => startShell(true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) closeTerminal();
  });
  return el;
}

function ensureTerminal() {
  if (state.term) return state.term;
  const TerminalCtor = globalThis.Terminal;
  if (!TerminalCtor) return null;

  const term = new TerminalCtor({
    fontFamily: '"JetBrains Mono", ui-monospace, Menlo, monospace',
    fontSize: 12.5,
    lineHeight: 1.25,
    cursorBlink: true,
    convertEol: false,
    theme: {
      background: "#0b1220",
      foreground: "#dbe4f0",
      cursor: "#7dd3fc",
      selectionBackground: "rgba(125, 211, 252, 0.25)",
      black: "#0b1220",
      red: "#fca5a5",
      green: "#86efac",
      yellow: "#fcd34d",
      blue: "#93c5fd",
      magenta: "#d8b4fe",
      cyan: "#7dd3fc",
      white: "#e2e8f0",
    },
  });
  term.open($("term-host"));

  const FitCtor = globalThis.FitAddon?.FitAddon;
  if (FitCtor) {
    state.fit = new FitCtor();
    term.loadAddon(state.fit);
    try {
      state.fit.fit();
    } catch {}
  }

  term.onData((data) => {
    if (state.socket?.readyState === WebSocket.OPEN) {
      state.socket.send(JSON.stringify({ type: "input", data }));
    }
  });
  term.onResize(({ cols, rows }) => {
    if (state.socket?.readyState === WebSocket.OPEN) {
      state.socket.send(JSON.stringify({ type: "resize", cols, rows }));
    }
  });

  state.term = term;
  return term;
}

export async function openTerminal(session) {
  const overlay = shell();
  if (!state.term && !globalThis.Terminal) {
    $("term-status").textContent = "xterm.js not loaded";
    overlay.hidden = false;
    return;
  }
  overlay.hidden = false;
  document.body.classList.add("terminal-open");
  state.open = true;
  state.session = session;
  ensureTerminal();
  await startShell();
}

export function closeTerminal() {
  state.open = false;
  const overlay = $("terminal-panel");
  if (overlay) overlay.hidden = true;
  document.body.classList.remove("terminal-open");
  stopShell();
}

async function startShell(restart = false) {
  const term = ensureTerminal();
  if (!term) return;
  if (restart) {
    stopShell();
    term.reset();
  }
  carry = "";
  if (state.socket) return;

  const cwd = state.session?.location?.directory ?? "";
  const query = cwd ? `?location%5Bdirectory%5D=${encodeURIComponent(cwd)}` : "";
  $("term-status").textContent = "starting …";
  $("term-cwd").textContent = cwd;

  let ptyID;
  try {
    const res = await fetch(`/rpc/pty${query}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "/bin/bash", args: ["-l"], cwd: cwd || undefined, title: "ClawCode terminal" }),
    });
    const json = await res.json();
    ptyID = json?.data?.id;
    if (!ptyID) throw new Error(JSON.stringify(json).slice(0, 120));
  } catch (err) {
    $("term-status").textContent = "failed: " + err.message;
    return;
  }

  state.ptyID = ptyID;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const dir = cwd ? `?directory=${encodeURIComponent(cwd)}` : "";
  const socket = new WebSocket(`${proto}://${location.host}/pty-ws/${encodeURIComponent(ptyID)}${dir}`);
  state.socket = socket;

  socket.onopen = () => {
    $("term-status").textContent = "connected";
    const dims = { cols: term.cols, rows: term.rows };
    socket.send(JSON.stringify({ type: "resize", cols: dims.cols, rows: dims.rows }));
    term.focus();
  };

  socket.onmessage = async (event) => {
    const data =
      typeof event.data === "string"
        ? event.data
        : event.data instanceof Blob
          ? await event.data.text()
          : new TextDecoder().decode(event.data);
    if (!data) return;
    feed(term, data);
  };

  socket.onclose = () => {
    $("term-status").textContent = "closed";
    state.socket = null;
    term.write("\r\n\x1b[90m[shell ended]\x1b[0m\r\n");
  };
  socket.onerror = () => {
    $("term-status").textContent = "connection error";
  };

  if (!state.resizeObserver && globalThis.ResizeObserver) {
    state.resizeObserver = new ResizeObserver(() => {
      try {
        state.fit?.fit();
      } catch {}
    });
    state.resizeObserver.observe($("term-host"));
  }
}

// The engine mixes terminal output with control frames: a NUL-prefixed cursor
// frame and a JSON echo of our own input and resize events. Chunks are not
// aligned to frames, so the stream is demultiplexed here.
const CONTROL_HINT = '{"type":';
let carry = "";

function feed(term, chunk) {
  carry += chunk;
  let guard = 0;

  while (carry.length && guard++ < 200) {
    if (carry.charCodeAt(0) === 0) {
      const end = closingBrace(carry, 1);
      if (end === -1) return; // wait for the rest of the frame
      carry = carry.slice(end + 1);
      continue;
    }

    const start = carry.indexOf("{" + '"type":');
    const nulStart = carry.indexOf("\u0000");

    const candidates = [start, nulStart].filter((i) => i >= 0);
    if (!candidates.length) {
      // Hold back a tail that could be the beginning of a control frame.
      const keep = Math.min(carry.length, CONTROL_HINT.length + 1);
      const tail = carry.slice(-keep);
      const maybe = CONTROL_HINT.startsWith(tail) || tail.startsWith("\u0000") || tail === "{";
      if (maybe) {
        const safe = carry.length - keep;
        if (safe > 0) {
          term.write(carry.slice(0, safe));
          carry = carry.slice(safe);
        }
        return;
      }
      term.write(carry);
      carry = "";
      return;
    }

    const first = Math.min(...candidates);
    if (first > 0) {
      term.write(carry.slice(0, first));
      carry = carry.slice(first);
    }
    const end = closingBrace(carry, carry.charCodeAt(0) === 0 ? 1 : 0);
    if (end === -1) return; // incomplete frame, wait
    carry = carry.slice(end + 1);
  }
}

function closingBrace(text, from) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stopShell() {
  try {
    state.socket?.close();
  } catch {}
  state.socket = null;
  if (state.ptyID) {
    fetch(`/rpc/pty/${encodeURIComponent(state.ptyID)}`, { method: "DELETE" }).catch(() => {});
    state.ptyID = null;
  }
}
