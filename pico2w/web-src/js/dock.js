// Desktop window layout: drag the handles to resize the windows, and move the line-by-line
// view (below the paper or down the side) and the controls (at the side or below the paper).
import {$, on, emit, prefs, clamp} from "./util.js";

const state = Object.assign({g: "below", p: "right", sideW: 0, gW: 0, gH: 0, pH: 0}, prefs.get("dock", {}));
const app = () => document.querySelector(".app");

function apply() {
  const a = app(), st = a.style;
  a.dataset.g = state.g;
  a.dataset.p = state.p;
  const set = (name, v) => (v ? st.setProperty(name, v + "px") : st.removeProperty(name));
  set("--sideW", state.sideW); set("--gW", state.gW); set("--gH", state.gH); set("--pH", state.pH);
  $("follow").classList.toggle("sized", state.g === "below" && state.gH > 0);
  const right = state.g === "right";
  $("dockG").setAttribute("aria-label", right ? "Move the line-by-line view below the paper" : "Move the line-by-line view to the side");
  $("dockG").title = right ? "Move below the paper" : "Move to the side";
  $("dockPLabel").textContent = state.p === "right" ? "Controls below the paper" : "Controls at the side";
  $("gripG").setAttribute("aria-orientation", right ? "vertical" : "horizontal");
  $("gripP").setAttribute("aria-orientation", state.p === "right" ? "vertical" : "horizontal");
  prefs.set("dock", state);
  emit("dock");
  // tell assistive tools how big each window is now
  requestAnimationFrame(() => {
    const f = $("follow").getBoundingClientRect(), pn = $("panel").getBoundingClientRect();
    $("gripG").setAttribute("aria-valuenow", Math.round(right ? f.width : f.height));
    $("gripP").setAttribute("aria-valuenow", Math.round(state.p === "right" ? pn.width : pn.height));
  });
}

// One handle: which size it changes depends on where its window is docked.
function grip(el, pick) {
  let drag = null;
  const limits = {sideW: [300, 900], gW: [260, 900], gH: [150, 1200], pH: [140, 900]};
  const sizeNow = key => {
    const r = (key === "sideW" || key === "pH" ? $("panel") : $("follow")).getBoundingClientRect();
    return key === "sideW" || key === "gW" ? r.width : r.height;
  };
  const setSize = (key, v) => {
    const max = key === "sideW" || key === "gW" ? window.innerWidth - 84 - 260 : window.innerHeight - 60 - 150;
    state[key] = Math.round(clamp(v, limits[key][0], Math.min(limits[key][1], max)));
    apply();
  };
  el.addEventListener("pointerdown", e => {
    const key = pick();
    drag = {key, x: e.clientX, y: e.clientY, v: sizeNow(key)};
    el.setPointerCapture(e.pointerId);
    el.classList.add("active");
    e.preventDefault();
  });
  el.addEventListener("pointermove", e => {
    if (!drag) return;
    // every window grows towards the paper: leftwards or upwards
    const d = drag.key === "sideW" || drag.key === "gW" ? drag.x - e.clientX : drag.y - e.clientY;
    setSize(drag.key, drag.v + d);
  });
  const end = () => { drag = null; el.classList.remove("active"); };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("dblclick", () => { state[pick()] = 0; apply(); });          // back to the usual size
  el.addEventListener("keydown", e => {
    const key = pick(), horiz = key === "sideW" || key === "gW";
    const step = (horiz ? {ArrowLeft: 24, ArrowRight: -24} : {ArrowUp: 24, ArrowDown: -24})[e.key];
    if (!step) return;
    e.preventDefault();
    setSize(key, sizeNow(key) + step);
  });
}

export function initDock() {
  grip($("gripG"), () => (state.g === "right" ? "gW" : "gH"));
  grip($("gripP"), () => (state.p === "right" ? "sideW" : "pH"));
  $("dockG").onclick = () => { state.g = state.g === "right" ? "below" : "right"; apply(); };
  $("dockP").onclick = () => { state.p = state.p === "right" ? "below" : "right"; apply(); };
  apply();
}
