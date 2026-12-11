// File API client + a brutalist open/save dialog that browses the server's file system.
window.Files = (() => {
  const $ = (id) => document.getElementById(id);
  const DIR_KEY = "contacts-py:dir";

  async function api(method, url, body) {
    const headers = { "X-Contact-App": "1" };
    if (body) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
    } catch {
      throw Object.assign(new Error("Cannot reach the server — is `uv run contact-app` still running?"), { status: 0 });
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 404 && data.detail === "Not Found") {
      // The route itself is missing: the page is newer than the running server process.
      window.dispatchEvent(new Event("server-outdated"));
      throw Object.assign(
        new Error("The running server is an older version without file support. Stop it (Ctrl+C) and run `uv run contact-app` again."),
        { status: 0, outdated: true },
      );
    }
    if (!res.ok) {
      const detail = data.detail ?? res.statusText;
      const err = new Error(typeof detail === "string" ? detail : detail.message);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const q = (path) => encodeURIComponent(path);
  const config = () => api("GET", "/api/config");
  const list = (path) => api("GET", `/api/fs/list?path=${q(path || "")}`);
  const read = (path) => api("GET", `/api/fs/read?path=${q(path)}`);
  const write = (path, content, expectedMtime = null, overwrite = false) =>
    api("POST", "/api/fs/write", { path, content, expected_mtime: expectedMtime, overwrite });

  // ---------------------------------------------------------------- dialog

  const dialog = $("file-dialog");
  const listEl = $("fd-list");
  const pathInput = $("fd-path");
  const nameInput = $("fd-name");
  const errorEl = $("fd-error");
  let mode = "open";
  let current = null; // last listing
  let resolvePick = null;

  function button(label, cls, onClick) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = `fd-item ${cls}`;
    b.textContent = label;
    b.addEventListener("click", onClick);
    li.append(b);
    return li;
  }

  async function navigate(path) {
    try {
      current = await list(path);
    } catch (e) {
      errorEl.textContent = e.message;
      return false;
    }
    errorEl.textContent = "";
    pathInput.value = current.path;
    localStorage.setItem(DIR_KEY, current.path);
    listEl.replaceChildren();
    if (current.parent) listEl.append(button("↰ ..", "fd-dir", () => navigate(current.parent)));
    for (const entry of current.entries) {
      if (entry.type === "dir") {
        listEl.append(button(`▸ ${entry.name}/`, "fd-dir", () => navigate(entry.path)));
      } else {
        listEl.append(button(entry.name, "fd-file", () => chooseFile(entry)));
      }
    }
    if (!current.entries.length) {
      const li = document.createElement("li");
      li.className = "fd-empty";
      li.textContent = "No folders or .py files here.";
      listEl.append(li);
    }
    return true;
  }

  function chooseFile(entry) {
    if (mode === "open") return finish(entry.path);
    nameInput.value = entry.name;
    nameInput.focus();
  }

  function submitName() {
    let name = nameInput.value.trim();
    if (!name || !current) return;
    if (name.includes("/")) {
      errorEl.textContent = "Enter just a file name — browse to the folder above.";
      return;
    }
    if (!name.endsWith(".py")) name += ".py";
    finish(`${current.path.replace(/\/$/, "")}/${name}`);
  }

  function finish(value) {
    const resolve = resolvePick;
    resolvePick = null;
    dialog.close();
    resolve?.(value);
  }

  dialog.addEventListener("close", () => finish(null));
  $("fd-close").addEventListener("click", () => dialog.close());
  $("fd-up").addEventListener("click", () => current?.parent && navigate(current.parent));
  $("fd-save").addEventListener("click", submitName);
  pathInput.addEventListener("keydown", (e) => e.key === "Enter" && navigate(pathInput.value.trim()));
  nameInput.addEventListener("keydown", (e) => e.key === "Enter" && submitName());

  /** Show the dialog; resolves to an absolute .py path, or null if cancelled. */
  function pick(pickMode, { dir = "", name = "contacts.py" } = {}) {
    mode = pickMode;
    $("fd-title").textContent = mode === "open" ? "OPEN A .PY FILE" : "SAVE AS";
    $("fd-save-row").hidden = mode === "open";
    nameInput.value = name;
    errorEl.textContent = "";
    listEl.replaceChildren();
    dialog.showModal();
    const start = dir || localStorage.getItem(DIR_KEY) || "";
    navigate(start).then((ok) => !ok && start && navigate(""));
    if (mode === "save") nameInput.select();
    return new Promise((resolve) => (resolvePick = resolve));
  }

  return { config, read, write, pick };
})();
