// Renders the live Contact objects (sent by the interpreter) as a phone contacts app.
window.Phone = (() => {
  const $ = (id) => document.getElementById(id);
  const list = $("contact-list");
  const empty = $("empty-state");
  const count = $("obj-count");
  const listScreen = $("list-screen");
  const detailScreen = $("detail-screen");
  const toast = $("toast");

  const objects = new Map(); // id -> event payload
  let openId = null;
  let toastTimer = null;

  const PALETTE = ["#ffe500", "#ff7ab6", "#62d2ff", "#7cff8a", "#ffa24c", "#c7a6ff", "#ff6b6b", "#3dffd0"];
  const NAME_KEYS = ["name", "full_name", "fullname", "display_name"];
  const PHONE_KEYS = ["phone", "phone_number", "number", "mobile", "cell", "tel"];
  const EMAIL_KEYS = ["email", "email_address", "mail"];

  // "_Contact__phone" and "_phone" both count as "phone" (name mangling / "private" attrs)
  const norm = (key) => key.replace(/^_[A-Za-z0-9]\w*?__(?=[A-Za-z])/, "").replace(/^_+/, "").toLowerCase();
  const text = (attr) => (attr ? (attr.value ?? attr.repr) : "");

  function pick(attrs, keys) {
    for (const [k, v] of Object.entries(attrs)) {
      if (keys.includes(norm(k)) && v.repr !== "None") return text(v);
    }
    return "";
  }

  function displayName(obj) {
    const name = pick(obj.attrs, NAME_KEYS);
    if (name) return name;
    return [pick(obj.attrs, ["first_name", "first", "firstname"]), pick(obj.attrs, ["last_name", "last", "lastname", "surname"])]
      .filter(Boolean)
      .join(" ");
  }

  function initials(name) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  function color(id) {
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }

  function el(tag, cls, content) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function avatar(obj, cls = "avatar") {
    const a = el("div", cls, initials(displayName(obj)));
    a.style.background = color(obj.id);
    return a;
  }

  // ------------------------------------------------------------------ list

  function renderList(flashId) {
    const items = [...objects.values()].map((o) => ({ o, name: displayName(o) }));
    items.sort((a, b) => (a.name ? 0 : 1) - (b.name ? 0 : 1) || a.name.localeCompare(b.name) || a.o.seq - b.o.seq);

    list.replaceChildren();
    let letter = null;
    for (const { o, name } of items) {
      const l = /^[a-z]/i.test(name) ? name[0].toUpperCase() : "#";
      if (l !== letter) {
        list.append(el("li", "section-letter", l));
        letter = l;
      }
      const row = el("li", "contact-row");
      if (o.leaving) row.classList.add("leaving");
      else if (o.isNew) row.classList.add("enter");
      else if (o.id === flashId) row.classList.add("flash");
      delete o.isNew;
      row.dataset.id = o.id;

      const meta = el("div", "meta");
      meta.append(el("div", "name", name || "(no name yet)"));
      const phone = pick(o.attrs, PHONE_KEYS);
      const email = pick(o.attrs, EMAIL_KEYS);
      if (phone) meta.append(el("div", "sub", `✆ ${phone}`));
      if (email) meta.append(el("div", "sub", `@ ${email}`));
      if (!phone && !email) meta.append(el("div", "sub", `${o.cls} @ ${o.hex_id}`));
      row.append(avatar(o), meta);
      if (o.state === "constructing") row.append(el("span", "tag tag-building", "__init__…"));
      else if (o.cls !== "Contact") row.append(el("span", "tag", o.cls));
      row.addEventListener("click", () => openDetail(o.id));
      list.append(row);
    }
    const n = objects.size;
    count.textContent = `${n} OBJECT${n === 1 ? "" : "S"}`;
    empty.hidden = n > 0;
    list.hidden = n === 0;
  }

  // ---------------------------------------------------------------- detail

  function openDetail(id) {
    openId = id;
    listScreen.hidden = true;
    detailScreen.hidden = false;
    renderDetail(new Set());
  }

  function closeDetail() {
    openId = null;
    detailScreen.hidden = true;
    listScreen.hidden = false;
  }

  function renderDetail(changed) {
    const o = objects.get(openId);
    if (!o) return closeDetail();

    const name = displayName(o);
    const av = $("detail-avatar");
    av.textContent = initials(name);
    av.style.background = color(o.id);
    $("detail-name").textContent = name || "(no name yet)";
    $("detail-class").textContent = o.state === "constructing" ? `${o.cls} · __init__ running…` : `${o.cls} object`;

    const fields = $("detail-fields");
    fields.replaceChildren();
    for (const [label, keys] of [["phone", PHONE_KEYS], ["email", EMAIL_KEYS]]) {
      const value = pick(o.attrs, keys);
      if (!value) continue;
      const row = el("div");
      row.append(el("dt", "", label), el("dd", "", value));
      fields.append(row);
    }
    fields.hidden = !fields.children.length;

    const meta = $("detail-meta");
    meta.replaceChildren();
    meta.append("type(obj) → ", Object.assign(el("b"), { textContent: o.cls }), el("br"));
    meta.append("id(obj)   → ", Object.assign(el("b"), { textContent: o.hex_id }), el("br"));
    meta.append("MRO       → ", [...o.mro, "object"].join(" → "));

    const body = $("detail-attrs");
    body.replaceChildren();
    const entries = Object.entries(o.attrs);
    if (!entries.length) {
      const tr = el("tr");
      const td = el("td", "none", "no instance attributes yet");
      td.colSpan = 3;
      tr.append(td);
      body.append(tr);
    }
    for (const [k, v] of entries) {
      const tr = el("tr", changed.has(k) ? "changed" : "");
      tr.append(el("td", "", `.${k}`), el("td", "", v.type), el("td", v.repr === "None" ? "none" : "", v.repr));
      body.append(tr);
    }
  }

  // ----------------------------------------------------------------- toast

  function notify(message, kind = "") {
    toast.textContent = message;
    toast.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.className = `toast ${kind}`), 2200);
  }

  // ---------------------------------------------------------------- events

  let seq = 0;

  function handle(ev) {
    switch (ev.op) {
      case "reset":
        objects.clear();
        closeDetail();
        renderList();
        break;

      case "create":
        objects.set(ev.id, { ...ev, seq: seq++, isNew: true });
        renderList(ev.id);
        notify(`+ new ${ev.cls} object @ ${ev.hex_id}`);
        break;

      case "update": {
        const prev = objects.get(ev.id);
        if (!prev) return;
        const changed = new Set(
          Object.keys({ ...prev.attrs, ...ev.attrs }).filter(
            (k) => JSON.stringify(prev.attrs[k]) !== JSON.stringify(ev.attrs[k]),
          ),
        );
        const finished = prev.state === "constructing" && ev.state === "ready";
        objects.set(ev.id, { ...ev, seq: prev.seq });
        renderList(ev.id);
        if (openId === ev.id) renderDetail(changed);
        if (finished) notify(`✓ ${displayName(ev) || ev.cls} — __init__ finished`);
        else if (changed.size) notify(`~ ${displayName(ev) || ev.hex_id}: ${[...changed].map((k) => "." + k).join(", ")} changed`);
        break;
      }

      case "delete": {
        const prev = objects.get(ev.id);
        if (!prev || prev.leaving) return;
        prev.leaving = true;
        renderList();
        setTimeout(() => {
          if (objects.get(ev.id) !== prev) return; // CPython reused the id for a new object
          objects.delete(ev.id);
          if (openId === ev.id) closeDetail();
          renderList();
        }, 380);
        notify(`× ${displayName(prev) || prev.cls} was garbage-collected`, "toast-delete");
        break;
      }
    }
  }

  $("back").addEventListener("click", closeDetail);

  function tickClock() {
    const d = new Date();
    $("clock").textContent = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  tickClock();
  setInterval(tickClock, 15000);
  renderList();

  return { handle };
})();
