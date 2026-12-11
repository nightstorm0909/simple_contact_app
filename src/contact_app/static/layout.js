// Draggable gutters between the phone / editor / terminal panels (sizes persist in localStorage).
(() => {
  const KEY = "contacts-py:layout";
  const GUTTER = 22;
  const DEFAULTS = { col: 0.3, row: 0.55 };
  const MIN = { col: [230, 380], row: [110, 110] }; // min px for [first, second] pane
  const layout = document.querySelector(".layout");
  const state = { ...DEFAULTS };
  try {
    Object.assign(state, JSON.parse(localStorage.getItem(KEY)) || {});
  } catch {}

  // Start and length (excluding the gutter) of the track shared by the two panes.
  function track(axis) {
    const r = layout.getBoundingClientRect();
    const cs = getComputedStyle(layout);
    if (axis === "col") {
      const start = r.left + parseFloat(cs.paddingLeft);
      return [start, r.right - parseFloat(cs.paddingRight) - start - GUTTER];
    }
    const start = r.top + parseFloat(cs.paddingTop);
    return [start, r.bottom - parseFloat(cs.paddingBottom) - start - GUTTER];
  }

  function apply() {
    layout.style.setProperty("--cols", `minmax(0, ${state.col}fr) ${GUTTER}px minmax(0, ${1 - state.col}fr)`);
    layout.style.setProperty("--rows", `minmax(0, ${state.row}fr) ${GUTTER}px minmax(0, ${1 - state.row}fr)`);
    gutters.col.setAttribute("aria-valuenow", Math.round(state.col * 100));
    gutters.row.setAttribute("aria-valuenow", Math.round(state.row * 100));
  }

  function set(axis, frac) {
    const size = track(axis)[1];
    const [minA, minB] = MIN[axis];
    const lo = Math.min(minA / size, 0.5);
    const hi = Math.max(1 - minB / size, 0.5);
    state[axis] = Math.round(Math.min(hi, Math.max(lo, frac)) * 1000) / 1000;
    apply();
  }

  const save = () => localStorage.setItem(KEY, JSON.stringify(state));

  const gutters = { col: document.getElementById("split-v"), row: document.getElementById("split-h") };

  for (const [axis, g] of Object.entries(gutters)) {
    g.setAttribute("aria-valuemin", "0");
    g.setAttribute("aria-valuemax", "100");

    g.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.classList.add("active");
      document.body.classList.add("resizing", `resizing-${axis}`);

      const move = (ev) => {
        const [start, size] = track(axis);
        const pos = axis === "col" ? ev.clientX : ev.clientY;
        set(axis, (pos - start - GUTTER / 2) / size);
      };
      const end = () => {
        g.removeEventListener("pointermove", move);
        g.removeEventListener("pointerup", end);
        g.removeEventListener("pointercancel", end);
        g.classList.remove("active");
        document.body.classList.remove("resizing", `resizing-${axis}`);
        save();
      };
      g.addEventListener("pointermove", move);
      g.addEventListener("pointerup", end);
      g.addEventListener("pointercancel", end);
    });

    g.addEventListener("keydown", (e) => {
      const back = axis === "col" ? "ArrowLeft" : "ArrowUp";
      const fwd = axis === "col" ? "ArrowRight" : "ArrowDown";
      if (e.key !== back && e.key !== fwd) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.1 : 0.02;
      set(axis, state[axis] + (e.key === fwd ? step : -step));
      save();
    });

    g.addEventListener("dblclick", () => {
      set(axis, DEFAULTS[axis]);
      save();
    });
  }

  apply();
})();
