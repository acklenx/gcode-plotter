// Links that reopen the app the way it was: which screen, where the windows are docked and
// how big they are, which Draw tool is showing, and the control that was clicked last, which
// flashes so the person opening the link can see what is meant. Everything is kept in the
// part of the address after "#", which never leaves the browser.
import {$, on, prefs} from "./util.js";

const TABS = ["control", "draw", "create", "console", "library", "settings", "wiring"];
const NUMS = {sw: "sideW", gw: "gW", gh: "gH", ph: "pH"};
const read = () => { try { return new URLSearchParams(location.hash.replace(/^#/, "")); } catch (e) { return new URLSearchParams(); } };

// ---- on the way in: runs as this file loads, before the screens set themselves up ----
// The address keeps following along while the page is used, so reloading your own page finds
// one there too. That is not a link somebody sent: this tab remembers the last one it wrote.
const arrived = read();
let own = false;
try { own = !!location.hash && sessionStorage.getItem("plotter.mylink") === location.hash; } catch (e) { /* no session storage */ }
const followed = arrived.has("t") && !own;
export const link = {tool: followed ? arrived.get("tool") : null, hl: followed ? arrived.get("hl") : null, used: followed};
if (followed && TABS.includes(arrived.get("t"))) prefs.set("tab", arrived.get("t"));
if (followed && (arrived.has("g") || arrived.has("p"))) {
  const d = prefs.get("dock", {});
  if (["below", "right"].includes(arrived.get("g"))) d.g = arrived.get("g");
  if (["below", "right"].includes(arrived.get("p"))) d.p = arrived.get("p");
  for (const [k, name] of Object.entries(NUMS)) { const v = parseInt(arrived.get(k), 10); d[name] = v >= 100 && v <= 3000 ? v : 0; }
  prefs.set("dock", d);
}

// ---- naming a control, and finding it again ----
// Only ids and data-* values are used, compared as plain text: nothing from a link is ever run or used as a selector.
const DATA = ["id", "step", "rot", "align", "al", "di", "to", "axis", "c", "dx", "tab"];
function keyOf(target) {
  const c = target.closest && target.closest('button, a[href], input, select, textarea, summary, [role=tab], [role=radio]');
  if (!c || c.closest("dialog, .lthumb, .toasts")) return null;
  if (c.id) return "i~" + c.id;
  if (c.dataset.f) return "f~" + c.dataset.f;
  const host = c.parentElement && c.parentElement.closest("[id]");
  if (!host) return null;
  for (const a of DATA) if (c.dataset[a] !== undefined) return `d~${host.id}~${a}~${c.dataset[a]}${a === "dx" ? "," + c.dataset.dy : ""}`;
  const same = [...host.querySelectorAll(c.tagName)];
  return `n~${host.id}~${c.tagName.toLowerCase()}~${same.indexOf(c)}`;
}
function find(key) {
  const [kind, a, b, ...rest] = String(key || "").split("~"), c = rest.join("~");
  if (kind === "i") return document.getElementById(a);
  if (kind === "f") return [...document.querySelectorAll("[data-f]")].find(e => e.dataset.f === [a, b, ...rest].filter(x => x !== undefined).join("~")) || null;
  const host = document.getElementById(a);
  if (!host) return null;
  if (kind === "d" && DATA.includes(b)) return [...host.querySelectorAll("*")].find(e => (b === "dx" ? e.dataset.dx + "," + e.dataset.dy : e.dataset[b]) === c) || null;
  if (kind === "n" && /^[a-z]+$/.test(b)) return host.getElementsByTagName(b)[parseInt(c, 10)] || null;
  return null;
}

// Flash it: open anything folded round it, bring it into view, and pulse an outline.
export function flash(key) {
  let tries = 0;
  const go = () => {
    const el = find(key);
    if (!el || !el.getClientRects().length) {
      if (el) for (let d = el.closest("details"); d; d = d.parentElement && d.parentElement.closest("details")) d.open = true;
      if (++tries < 25) setTimeout(go, 160);
      return;
    }
    for (let d = el.closest("details"); d; d = d.parentElement && d.parentElement.closest("details")) d.open = true;
    el.scrollIntoView({block: "center", inline: "center"});
    for (const old of document.querySelectorAll(".flashme")) old.classList.remove("flashme");
    el.classList.add("flashme");
    const stop = () => el.classList.remove("flashme");
    el.addEventListener("pointerdown", stop, {once: true});
    setTimeout(stop, 12000);
  };
  go();
}

// ---- on the way out: keep the address up to date as the page is used ----
let last = arrived.get("hl") || null, live = false;
function write() {
  if (!live) return;
  const app = document.querySelector(".app"), d = prefs.get("dock", {}), q = new URLSearchParams();
  q.set("t", app.dataset.tab || "control");
  q.set("g", d.g || "below"); q.set("p", d.p || "right");
  for (const [k, name] of Object.entries(NUMS)) if (d[name]) q.set(k, Math.round(d[name]));
  const tool = document.querySelector('#toolGrid [aria-checked="true"]');
  if (app.dataset.tab === "create" && tool) q.set("tool", tool.dataset.id);
  if (last) q.set("hl", last);
  try { history.replaceState(null, "", "#" + q.toString()); sessionStorage.setItem("plotter.mylink", location.hash); } catch (e) { /* some embedded browsers forbid it */ }
}
export const currentLink = () => { live = true; write(); return location.href; };

export function initLink() {
  // the address starts to follow along with the first click, so simply opening the page leaves it alone
  document.addEventListener("click", e => {
    if (!e.isTrusted && !window.__linkTest) return;
    const k = keyOf(e.target);
    if (k) last = k;
    live = true;
    setTimeout(write, 0);
  }, true);
  on("tab", () => setTimeout(write, 0));
  on("dock", () => setTimeout(write, 0));
  if (link.hl) setTimeout(() => flash(link.hl), 500);
  const copy = $("copyLink");
  if (copy) copy.onclick = async () => {
    const url = currentLink();
    try { await navigator.clipboard.writeText(url); copy.textContent = "Link copied"; } catch (e) { prompt("Copy this link", url); }
    setTimeout(() => { copy.textContent = "Copy a link to this view"; }, 2500);
  };
}
