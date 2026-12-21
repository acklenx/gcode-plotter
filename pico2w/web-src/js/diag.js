// A log of what happened, to copy and paste when something goes wrong: commands with their timings, connections and drops,
// slow or failed status replies, alarms, errors and what the app told you. Kept on this phone or computer (localStorage
// pp.diag, the last 400 lines), so it survives a reload. No imports: anything may write to it.
const KEY = "pp.diag", MAX = 400;
let lines = [];
try { lines = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { lines = []; }
let header = () => [];
let total = lines.length;      // lines logged since this page opened, plus those kept from before: numbers for after()
let saveTimer = 0;

const pad = (n, w = 2) => String(n).padStart(w, "0");
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

// Detailed or short. Short keeps what matters: opened and closed, connections and drops, drawings, alarms, errors, updates.
// Detailed adds every command with its timings, slow answers and the cloud's comings and goings. It follows the plotter's
// setting (logDetail) when one is connected and is remembered for when none is. The default meant for good is the short log;
// detailed FOR NOW (2026-12-21): set DETAIL_DEFAULT to false here and DEFAULT_LOG_DETAIL to 0 in lib/plotcore/hal.h.
export const DETAIL_DEFAULT = true;
let detailed = DETAIL_DEFAULT;
try { const v = localStorage.getItem("pp.diagDetail"); if (v === "0" || v === "1") detailed = v === "1"; } catch (e) { /* off */ }
export const isDetailed = () => detailed;
export function setDetailed(on) {
  on = !!on;
  if (on === detailed) return;
  detailed = on;
  try { localStorage.setItem("pp.diagDetail", on ? "1" : "0"); } catch (e) { /* off */ }
  log("log", on ? "detailed from here on" : "short from here on: opened and closed, connections, drawings, alarms, errors");
}
// a line only the detailed log keeps
export function detail(kind, text) { if (detailed) log(kind, text); }

export function log(kind, text) {
  lines.push(`${stamp()}  ${kind.padEnd(7)} ${String(text).replace(/\s+/g, " ").trim()}`);
  total++;
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  // saved within 300 ms of the first unsaved line. Until 2026-12-20 each new line pushed the save back again, so with lines
  // coming more often than every 300 ms nothing was saved until they stopped (and a reload lost them).
  if (!saveTimer) saveTimer = setTimeout(save, 300);
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch (e) { /* full or off */ }
}
// leaving or hiding the page (switching apps on a phone): save now, the timer may never run
// (a phone often never says the app was closed when it is swiped away: "hidden" is the last word it is sure to get)
if (typeof addEventListener === "function") {
  addEventListener("pagehide", () => { log("app", "closed"); save(); });
  addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { detail("app", "hidden (in the background, or the screen went off)"); save(); }
    else detail("app", "shown again");
  });
}
export function setHeader(fn) { header = fn; }
export function clear() { lines = []; try { localStorage.removeItem(KEY); } catch (e) { /* off */ } }
export function text() {
  let head = [];
  try { head = header(); } catch (e) { head = ["(header failed: " + e.message + ")"]; }
  return ["Pen plotter log, copied " + stamp(), ...head, "", ...(lines.length ? lines : ["(nothing logged yet)"])].join("\n");
}
export const count = () => lines.length;
// the lines logged after the one stamped `stamp` (each line starts with its time), and the stamp to ask from next time
export function after(stamp) {
  const out = stamp ? lines.filter(l => l.slice(0, 23) > stamp) : lines.slice();
  return {lines: out, next: out.length ? out[out.length - 1].slice(0, 23) : stamp};
}
export const totalCount = () => total;
