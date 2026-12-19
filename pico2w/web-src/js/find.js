// Finding plotters. Several plotters may be on one network, each at its own address, and a phone may also be on a plotter's own
// network. A plotter answers GET /api/who to anyone ("who are you": its name, its id, nothing else). This asks the likely addresses,
// keeps what answered, and lets the person open one. Opening is plain navigation to that plotter's own page: nothing is
// controlled from here, so the plotter's rule that only its own page may command it stays as it is.
import {$, h, prefs, dialog} from "./util.js";
import {S} from "./app.js";
import {conn} from "./api.js";

const COMMON = ["192.168.0", "192.168.1", "192.168.2", "192.168.50", "192.168.68", "192.168.86", "192.168.178", "10.0.0", "10.0.1"];
export const found = [];      // the plotters that answered last time: [{addr, name, id, busy}], this one left out
let looking = null, looked = 0;

// The addresses worth asking. On a plotter's own page that is its neighbours (.200 to .209 on the same network). On a page from elsewhere
// (the installed app) the network is not known, so the usual home networks are tried. Addresses that answered before come first.
export function candidates() {
  const m = /^(\d+\.\d+\.\d+)\.\d+$/.exec(location.hostname), out = new Set(prefs.get("plotters", []).map(p => p.addr));
  out.add("192.168.4.1");
  for (const net of m ? [m[1]] : COMMON) for (let i = 200; i < 210; i++) out.add(net + "." + i);
  out.delete(location.host);
  out.delete(location.hostname);
  return [...out];
}
async function who(addr, ms) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(`http://${addr}/api/who`, {mode: "cors", cache: "no-store", credentials: "omit", signal: ctl.signal, targetAddressSpace: "local"});
    const j = await r.json();
    return j && j.plotter ? {addr, name: j.name || "Pen Plotter", id: j.id || "", busy: !!j.busy} : null;
  } catch (e) { return null; } finally { clearTimeout(timer); }
}
// Ask them all at once. Resolves with the list; only one search runs at a time.
export function findPlotters(ms = 1800) {
  if (looking) return looking;
  looking = Promise.all(candidates().map(a => who(a, ms))).then(list => {
    const mine = S.settings && S.settings.id, seen = new Set(), got = [];
    for (const p of list) if (p && !(p.id && p.id === mine) && !seen.has(p.id || p.addr)) { seen.add(p.id || p.addr); got.push(p); }
    got.sort((a, b) => a.name.localeCompare(b.name) || a.addr.localeCompare(b.addr));
    found.length = 0;
    found.push(...got);
    if (got.length) prefs.set("plotters", got.map(p => ({addr: p.addr, name: p.name, id: p.id})).concat(prefs.get("plotters", []).filter(k => !got.some(p => p.addr === k.addr))).slice(0, 12));
    looking = null;
    looked = Date.now();
    return got;
  });
  return looking;
}
export const openPlotter = p => { location.href = `http://${p.addr}/`; };

// The box that lists them. On a plotter's own page the first line is that plotter.
export async function plottersBox() {
  const list = h("div", {class: "plist", id: "plotterList"}), note = h("p", {class: "note", id: "plotterNote", text: "Looking for plotters…"});
  const fill = got => {
    const rows = [];
    if (conn.mode === "http" && S.settings) rows.push(h("div", {class: "prow here"}, h("b", {text: S.settings.name}), h("span", {text: `${location.host} · this one`})));
    for (const p of got) rows.push(h("a", {class: "prow", href: `http://${p.addr}/`}, h("b", {text: p.name}), h("span", {text: p.addr + (p.busy ? " · busy" : "")})));
    list.replaceChildren(...rows);
    note.textContent = got.length ? "Tap a plotter to open it." : "No other plotter answered. A plotter on its own Wi-Fi is at 192.168.4.1; on your Wi-Fi it takes an address ending in 200, 201 and so on.";
  };
  fill(found);
  findPlotters().then(fill);
  for (;;) {
    const what = await dialog({title: "Plotters", body: [list, note], buttons: [{label: "Look again", value: "again", kind: "ghost"}, {label: "Close", value: null, kind: "primary"}]});
    if (what !== "again") return;
    note.textContent = "Looking for plotters…";
    findPlotters().then(fill);
  }
}

// With no plotter connected, keep looking: when the page starts, and every `every` ms after. If the very first look finds exactly one,
// open it (that is nearly always what is wanted); otherwise the notice bar offers what was found. onChange() is called when the list changes.
export function watchForPlotters(onChange, every = 15000) {
  let first = true;
  const tick = async () => {
    const idle = conn.mode === "demo" || (conn.mode === "http" && !S.online);
    if (idle && !document.hidden) {
      const had = found.map(p => p.addr).join(), got = await findPlotters();
      if (first && got.length === 1 && conn.mode === "demo" && prefs.get("autoOpen", true)) return openPlotter(got[0]);
      if (got.map(p => p.addr).join() !== had) onChange();
    } else if (!idle && found.length && Date.now() - looked > 60000) { found.length = 0; onChange(); }
    first = false;
    setTimeout(tick, every);
  };
  setTimeout(tick, 1200);
}
