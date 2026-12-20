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

export function log(kind, text) {
  lines.push(`${stamp()}  ${kind.padEnd(7)} ${String(text).replace(/\s+/g, " ").trim()}`);
  total++;
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch (e) { /* full or off */ } }, 300);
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
