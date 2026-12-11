// Startup timeline for diagnosing slow loads. Enable with ?debug in the URL or `contact-app --debug`.
window.Debug = (() => {
  const KEY = "contacts-py:debug";
  const params = new URLSearchParams(location.search);
  if (params.has("debug")) localStorage.setItem(KEY, params.get("debug") === "0" ? "0" : "1");
  let enabled = localStorage.getItem(KEY) === "1";
  const marks = []; // recorded even when disabled, so enabling later still shows the whole startup
  let panel = null;

  function mark(label, note = "") {
    marks.push({ t: performance.now(), label, note });
    if (enabled) render();
  }

  function navigationMarks() {
    const nav = performance.getEntriesByType("navigation")[0];
    if (!nav) return [];
    const out = [
      { t: nav.requestStart, label: "page request sent" },
      { t: nav.responseEnd, label: "page HTML received" },
      { t: nav.domInteractive, label: "HTML parsed, scripts ran" },
      { t: nav.domContentLoadedEventEnd, label: "DOMContentLoaded" },
    ];
    if (nav.loadEventEnd) out.push({ t: nav.loadEventEnd, label: "window load (all assets)" });
    return out.filter((m) => m.t > 0).map((m) => ({ ...m, note: "" }));
  }

  function slowAssets() {
    return performance
      .getEntriesByType("resource")
      .filter((r) => r.initiatorType !== "fetch" && r.initiatorType !== "xmlhttprequest")
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 5)
      .map((r) => `${r.name.split("/").pop()} ${r.duration.toFixed(0)}ms`);
  }

  function rows() {
    const all = [...navigationMarks(), ...marks].sort((a, b) => a.t - b.t);
    let prev = 0;
    return all.map((m) => {
      const row = { at: m.t, delta: m.t - prev, label: m.label, note: m.note };
      prev = m.t;
      return row;
    });
  }

  function render() {
    if (!panel) {
      panel = document.createElement("aside");
      panel.className = "debug-panel";
      panel.innerHTML =
        '<div class="debug-bar"><b>DEBUG · STARTUP TIMELINE</b><span>' +
        '<button type="button" data-act="copy">COPY</button><button type="button" data-act="off">OFF</button>' +
        '<button type="button" data-act="close">✕</button></span></div><table><thead><tr>' +
        "<th>t (ms)</th><th>+Δ</th><th>stage</th></tr></thead><tbody></tbody></table><div class=\"debug-assets\"></div>";
      panel.addEventListener("click", (e) => {
        const act = e.target.dataset?.act;
        if (act === "copy") navigator.clipboard?.writeText(report());
        if (act === "off") {
          localStorage.setItem(KEY, "0");
          enabled = false;
        }
        if (act === "close" || act === "off") panel.remove(), (panel = null);
      });
      document.body.append(panel);
    }
    const data = rows();
    const slowest = Math.max(...data.map((r) => r.delta));
    const body = panel.querySelector("tbody");
    body.replaceChildren(
      ...data.map((r) => {
        const tr = document.createElement("tr");
        if (r.delta === slowest && slowest > 50) tr.className = "slow";
        for (const v of [r.at.toFixed(0), `+${r.delta.toFixed(0)}`, r.label + (r.note ? ` — ${r.note}` : "")]) {
          const td = document.createElement("td");
          td.textContent = v;
          tr.append(td);
        }
        return tr;
      }),
    );
    panel.querySelector(".debug-assets").textContent = `slowest assets: ${slowAssets().join(" · ")}`;
  }

  function report() {
    return rows()
      .map((r) => `${r.at.toFixed(0).padStart(6)} ms  +${r.delta.toFixed(0).padStart(5)}  ${r.label}${r.note ? ` — ${r.note}` : ""}`)
      .join("\n");
  }

  function enable() {
    enabled = true;
    render();
  }

  window.addEventListener("load", () => setTimeout(() => enabled && render(), 0));
  mark("debug.js loaded");

  return {
    mark,
    enable,
    get enabled() {
      return enabled;
    },
    report() {
      console.log(report());
      return report();
    },
  };
})();
