(() => {
  Debug.mark("app.js started (all scripts loaded)");
  const $ = (id) => document.getElementById(id);
  const STORAGE_KEY = "contacts-py:code"; // draft of the untitled buffer
  const FILE_KEY = "contacts-py:file";

  // ------------------------------------------------------------------ theme

  const TERM_THEMES = {
    light: {
      background: "#ffffff", foreground: "#0a0a0a", cursor: "#ff3d00", cursorAccent: "#ffffff",
      selectionBackground: "#ffe50099",
      black: "#0a0a0a", red: "#d70000", green: "#007a3d", yellow: "#9a7b00", blue: "#0040ff",
      magenta: "#c2185b", cyan: "#00838f", white: "#5c5c5c",
      brightBlack: "#5c5c5c", brightRed: "#ff3d00", brightGreen: "#00a152", brightYellow: "#b38f00",
      brightBlue: "#2962ff", brightMagenta: "#d81b60", brightCyan: "#0097a7", brightWhite: "#0a0a0a",
    },
    dark: {
      background: "#141414", foreground: "#f2f2f2", cursor: "#ffe500", cursorAccent: "#141414",
      selectionBackground: "#ffe50055",
      black: "#141414", red: "#ff5a5a", green: "#19e68c", yellow: "#ffe500", blue: "#6ea8ff",
      magenta: "#ff6fa8", cyan: "#3dd6ff", white: "#d0d0d0",
      brightBlack: "#7a7a7a", brightRed: "#ff7b7b", brightGreen: "#7ee787", brightYellow: "#fff27a",
      brightBlue: "#9cc2ff", brightMagenta: "#ff9cc4", brightCyan: "#8ae6ff", brightWhite: "#ffffff",
    },
  };

  const currentTheme = () => document.documentElement.dataset.theme;

  $("theme-toggle").addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
    term.options.theme = TERM_THEMES[next];
    editor.refresh();
  });

  // ----------------------------------------------------------------- editor

  const examples = window.EXAMPLES;
  const select = $("examples");
  select.append(new Option("EXAMPLES…", "", true, true));
  select.options[0].disabled = true;
  examples.forEach((ex, i) => select.append(new Option(ex.title, String(i))));

  const editor = CodeMirror($("editor"), {
    value: localStorage.getItem(STORAGE_KEY) ?? examples[0].code,
    mode: "python",
    lineNumbers: true,
    indentUnit: 4,
    tabSize: 4,
    matchBrackets: true,
    autoCloseBrackets: true,
    styleActiveLine: true,
    extraKeys: {
      Tab: (cm) => (cm.somethingSelected() ? cm.indentSelection("add") : cm.replaceSelection("    ")),
      "Shift-Tab": (cm) => cm.indentSelection("subtract"),
      "Ctrl-Enter": () => run(),
      "Cmd-Enter": () => run(),
      "Ctrl-/": "toggleComment",
      "Cmd-/": "toggleComment",
    },
  });

  // ------------------------------------------------------------------ files

  let file = null; // {path, name, dir, mtime} of the open file; null = untitled
  let cleanGen = editor.changeGeneration(true);
  const isDirty = () => !editor.isClean(cleanGen);

  let home = "";
  const tilde = (p) => (home && (p === home || p.startsWith(home + "/")) ? "~" + p.slice(home.length) : p);

  function updateTitle() {
    const name = file ? file.name : "untitled";
    const label = $("file-name");
    label.textContent = name + (isDirty() ? " ●" : "");
    label.title = file ? file.path : "Not saved to disk — use SAVE AS to create a .py file";
    $("file-path").textContent = file ? tilde(file.path) : "untitled — not saved to disk yet (use SAVE AS)";
    $("file-path").title = file ? file.path : "";
    document.title = `${isDirty() ? "● " : ""}${name} — A simple contact app`;
  }

  function load(content, info) {
    file = info;
    if (info) localStorage.setItem(FILE_KEY, info.path);
    else localStorage.removeItem(FILE_KEY);
    editor.setValue(content);
    editor.clearHistory();
    cleanGen = editor.changeGeneration(true);
    updateTitle();
  }

  function markSaved(info) {
    file = info;
    localStorage.setItem(FILE_KEY, info.path);
    cleanGen = editor.changeGeneration(true);
    updateTitle();
  }

  const confirmDiscard = () =>
    !isDirty() || confirm(`Discard unsaved changes to ${file ? file.name : "the untitled file"}?`);

  async function openFile(path) {
    const data = await Files.read(path);
    load(data.content, { path: data.path, name: data.name, dir: data.dir, mtime: data.mtime });
  }

  async function openDialog() {
    if (!confirmDiscard()) return;
    const path = await Files.pick("open", { dir: file?.dir });
    if (!path) return;
    try {
      await openFile(path);
      editor.focus();
    } catch (e) {
      alert(`Could not open ${path}\n\n${e.message}`);
    }
  }

  async function writeTo(path, expectedMtime, conflictQuestion) {
    const content = editor.getValue();
    try {
      return await Files.write(path, content, expectedMtime);
    } catch (e) {
      if (e.status === 409 && confirm(conflictQuestion)) return Files.write(path, content, null, true);
      if (e.status !== 409) alert(`Could not save ${path}\n\n${e.message}`);
      return null;
    }
  }

  async function saveAs() {
    const path = await Files.pick("save", { dir: file?.dir, name: file?.name || "contacts.py" });
    if (!path) return false;
    const info = await writeTo(path, null, `${path.split("/").pop()} already exists. Replace it?`);
    if (!info) return false;
    localStorage.removeItem(STORAGE_KEY);
    markSaved(info);
    return true;
  }

  async function save() {
    if (!file) return saveAs();
    const info = await writeTo(
      file.path,
      file.mtime,
      `${file.name} was changed on disk since it was opened.\nOverwrite it with the editor contents?`,
    );
    if (!info) return false;
    markSaved(info);
    return true;
  }

  editor.on("change", () => {
    if (!file) localStorage.setItem(STORAGE_KEY, editor.getValue());
    updateTitle();
  });
  Debug.mark("editor created");

  // Pick up edits made to the open file in another editor.
  window.addEventListener("focus", async () => {
    if (!file || isDirty()) return;
    try {
      const data = await Files.read(file.path);
      if (data.mtime === file.mtime) return;
      const cursor = editor.getCursor();
      load(data.content, { ...file, mtime: data.mtime });
      editor.setCursor(cursor);
    } catch {}
  });

  window.addEventListener("beforeunload", (e) => {
    if (file && isDirty()) e.preventDefault();
  });

  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  document.addEventListener(
    "keydown",
    (e) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey) return;
      if (!isMac && $("terminal").contains(e.target)) return; // keep Ctrl+S/O for the REPL
      const key = e.key.toLowerCase();
      if (key !== "s" && key !== "o") return;
      e.preventDefault();
      e.stopPropagation();
      if (key === "o") openDialog();
      else if (e.shiftKey) saveAs();
      else save();
    },
    true,
  );

  $("open").addEventListener("click", openDialog);
  $("save").addEventListener("click", save);
  $("save-as").addEventListener("click", saveAs);

  select.addEventListener("change", () => {
    const ex = examples[Number(select.value)];
    select.selectedIndex = 0;
    if (!ex || !confirmDiscard()) return;
    load(ex.code, null); // examples open as untitled; SAVE AS turns them into a file
    localStorage.setItem(STORAGE_KEY, ex.code);
    editor.focus();
  });

  window.addEventListener("server-outdated", () => ($("server-warning").hidden = false));

  const initialLoad = (async () => {
    const cfg = await Files.config().catch(() => ({}));
    Debug.mark("config fetched");
    if (cfg.debug) Debug.enable();
    home = cfg.home || "";
    const path = cfg.initial_file || localStorage.getItem(FILE_KEY);
    if (!path) return updateTitle();
    try {
      await openFile(path);
      Debug.mark("file opened", file?.name);
    } catch (e) {
      if (e.status === 404) localStorage.removeItem(FILE_KEY); // the file was deleted/moved
      updateTitle();
    }
  })();

  // --------------------------------------------------------------- terminal

  const term = new Terminal({
    fontFamily: '"JetBrains Mono", "IBM Plex Mono", "SF Mono", ui-monospace, Menlo, monospace',
    fontSize: 14,
    lineHeight: 1.15,
    cursorBlink: true,
    cursorStyle: "block",
    scrollback: 5000,
    macOptionIsMeta: true,
    theme: TERM_THEMES[currentTheme()],
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open($("terminal"));
  Debug.mark("terminal widget created");

  // --------------------------------------------------------------- socket

  let ws = null;
  const conn = $("conn");

  function send(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  function sendSize() {
    send({ type: "resize", rows: term.rows, cols: term.cols });
  }

  function setConn(online) {
    conn.textContent = online ? "LIVE" : "OFFLINE";
    conn.className = `chip ${online ? "chip-on" : "chip-off"}`;
  }

  let retryDelay = 150;

  function connect() {
    Debug.mark("WebSocket connecting");
    fit.fit();
    const lastFile = file?.path || localStorage.getItem(FILE_KEY) || "";
    const query = new URLSearchParams({
      rows: term.rows,
      cols: term.cols,
      cwd: lastFile.slice(0, lastFile.lastIndexOf("/")),
      debug: Debug.enabled ? "1" : "0",
    });
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?${query}`);
    ws.onopen = () => {
      Debug.mark("WebSocket open (server starts the REPL immediately)");
      retryDelay = 150;
      setConn(true);
      sendSize();
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "output") term.write(msg.data);
      else if (msg.type === "phone") Phone.handle(msg);
      else if (msg.type === "debug") Debug.mark(`server: ${msg.stage}`, `${msg.ms} ms after the server started it`);
      else if (msg.type === "status" && msg.cwd) {
        $("term-cwd").textContent = msg.scratch ? `${tilde(msg.cwd)}  (temporary scratch folder)` : tilde(msg.cwd);
        $("term-cwd").title = msg.cwd;
      }
    };
    ws.onclose = () => {
      if (conn.textContent === "LIVE") {
        Phone.handle({ op: "reset" });
        term.write("\r\n\x1b[31m[disconnected from server — retrying…]\x1b[0m\r\n");
      }
      setConn(false);
      setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 2000); // reconnect quickly once the server is back
    };
  }

  term.onData((data) => send({ type: "input", data }));
  term.onResize(sendSize);
  new ResizeObserver(() => fit.fit()).observe($("terminal"));
  new ResizeObserver(() => editor.refresh()).observe($("editor"));

  // -------------------------------------------------------------- font size

  const FONT_KEY = "contacts-py:font";
  const root = document.documentElement.style;
  const FONTS = {
    editor: {
      min: 10, max: 36, step: 1, def: 14, label: (v) => `${v}px`,
      apply: (v) => {
        root.setProperty("--fs-editor", `${v}px`);
        editor.refresh();
      },
    },
    terminal: {
      min: 9, max: 36, step: 1, def: 14, label: (v) => `${v}px`,
      apply: (v) => {
        term.options.fontSize = v;
        fit.fit();
      },
    },
    phone: {
      min: 0.6, max: 2, step: 0.1, def: 1, label: (v) => `${Math.round(v * 100)}%`,
      apply: (v) => root.setProperty("--phone-text", String(v)),
    },
  };
  const fontSizes = {};
  try {
    Object.assign(fontSizes, JSON.parse(localStorage.getItem(FONT_KEY)) || {});
  } catch {}

  function setFont(name, value) {
    const f = FONTS[name];
    const v = Math.round(Math.min(f.max, Math.max(f.min, value)) * 100) / 100;
    fontSizes[name] = v;
    f.apply(v);
    const val = document.querySelector(`.font-ctl[data-font="${name}"] .font-val`);
    if (val) val.textContent = f.label(v);
  }

  function stepFont(name, dir) {
    const f = FONTS[name];
    setFont(name, dir === 0 ? f.def : (fontSizes[name] ?? f.def) + dir * f.step);
  }

  document.querySelectorAll(".font-ctl").forEach((ctl) => {
    ctl.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-step]");
      if (!btn) return;
      const dir = Number(btn.dataset.step);
      const name = ctl.dataset.font;
      for (const n of name === "all" ? Object.keys(FONTS) : [name]) stepFont(n, dir);
      localStorage.setItem(FONT_KEY, JSON.stringify(fontSizes));
    });
  });

  for (const [name, f] of Object.entries(FONTS)) setFont(name, fontSizes[name] ?? f.def);

  async function run() {
    if (file) {
      if (isDirty() && !(await save())) return;
      send({ type: "run", path: file.path });
    } else {
      send({ type: "run", code: editor.getValue() });
    }
    term.focus();
  }

  $("run").addEventListener("click", run);
  $("restart").addEventListener("click", () => {
    send({ type: "restart", cwd: file?.dir });
    term.focus();
  });
  $("clear").addEventListener("click", () => {
    term.clear();
    term.focus();
  });
  $("interrupt").addEventListener("click", () => {
    send({ type: "input", data: "\x03" });
    term.focus();
  });

  setConn(false);
  connect(); // in parallel with loading the file; the server picks the folder from the URL
})();
