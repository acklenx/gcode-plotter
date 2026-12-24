// Shared application state and the few actions every screen needs.
import {homeXY} from "./geom.js";
import {api, conn} from "./api.js";
import * as diag from "./diag.js";
import {emit, toast, prefs} from "./util.js";

export const S = {
  online: false,
  status: null,
  settings: {areaW: 80, areaH: 80, stepsPerMmX: 54.1, stepsPerMmY: 54.1, maxSpeed: 8, drawSpeed: 8, startSpeed: 2.5, accel: 15, penUp: 60, penDown: 80, penLoad: 6, penSettleMs: 150, penRate: 70, endstops: 0},
  paper: null,
  step: prefs.get("step", 5),
  items: [],        // the drawing: a stack of layers, drawn first to last (see doc.js)
  sel: null,        // id of the selected layer (the main one when several are selected), or null
  sels: [],         // ids of every selected layer, the main one included
  name: "",         // the drawing's name once it has been saved
  plan: null,       // what will be drawn (see plan.js)
  uploading: false,
};

// The layer the controls act on: the selected one, or failing that the newest. A blank layer (an empty sketch) has nothing
// to set: with one selected the newest layer that has something on it is used, and with only blank layers there is none.
Object.defineProperty(S, "doc", {get() {
  const blank = d => d.kind === "shapes" && d.toolId === "sketch" && !d.shapes.length;
  const sel = S.sel && S.items.find(d => d.id === S.sel);
  if (sel && !blank(sel)) return sel;
  for (let i = S.items.length - 1; i >= 0; i--) if (S.items[i].kind !== "pause" && !blank(S.items[i])) return S.items[i];
  return null;
}});

export const jobActive = () => !!(S.status && S.status.job && S.status.job.active);
export const moving = () => !S.online || S.uploading || !S.status || !["idle", "paused", "alarm"].includes(S.status.state);
// Jogging and pen moves are allowed when idle, and while a drawing is paused.
export const canJog = () => S.online && !S.uploading && S.status && (S.status.state === "idle" || S.status.state === "paused" || S.status.state === "moving" || S.status.state === "alarm");

// How long the last command took, split up: to the plotter and back, waiting there, and moving (shown in Help, About, and kept
// for the last 10 in localStorage pp.cmdTimes). For a move, also what it should take at the speed set.
export const timing = {last: null};
function expectedSecs(lines) {
  const st = S.settings || {};
  const g0 = lines.find(l => /^G0\b/i.test(l));
  if (!g0 || !st.maxSpeed) return null;
  const v = a => { const m = new RegExp(a + "(-?[\\d.]+)", "i").exec(g0); return m ? +m[1] : 0; };
  const d = Math.hypot(v("X"), v("Y"));
  return d ? {mm: d, secs: d / st.maxSpeed, speed: st.maxSpeed} : null;
}
export function noteStatus(st) {
  const t = timing.last;
  if (!t || t.done || !t.accepted || !st) return;
  const now = performance.now();
  if (!t.started && st.now && t.lines.some(l => st.now.toUpperCase() === l.toUpperCase())) t.started = now;
  if (st.state === "idle" && now - t.accepted > 50) {
    if (!t.started) t.started = t.accepted;      // too quick to be seen running
    t.done = now;
    try {
      const keep = JSON.parse(localStorage.getItem("pp.cmdTimes") || "[]");
      keep.unshift({at: Date.now(), cmd: t.lines.join(" "), link: Math.round(t.accepted - t.sent), wait: Math.round(t.started - t.accepted), move: Math.round(t.done - t.started), mode: t.mode});
      localStorage.setItem("pp.cmdTimes", JSON.stringify(keep.slice(0, 10)));
    } catch (e) { /* storage full or off */ }
    diag.detail("cmd", timingText().replace(/^Last command /, ""));
  }
}
export function timingText() {
  const t = timing.last;
  if (!t) return "";
  const s = ms => (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + " s";
  const cmd = t.lines.filter(l => !/^G9[01]$/i.test(l)).join(" ");
  if (!t.accepted) return `Last command (${cmd}): sent ${s(performance.now() - t.sent)} ago, no answer yet.`;
  let out = `Last command (${cmd}): reached the plotter and answered in ${s(t.accepted - t.sent)}`;
  if (!t.done) return out + (t.started ? `, moving for ${s(performance.now() - t.started)} so far.` : `, waiting there for ${s(performance.now() - t.accepted)}.`);
  out += `, waited there ${s(t.started - t.accepted)}, moved for ${s(t.done - t.started)}`;
  if (t.expect) out += ` (${t.expect.mm.toFixed(1)} mm at the set top speed of ${t.expect.speed} mm/s should take about ${s(t.expect.secs * 1000)})`;
  return out + ".";
}

export async function send(lines, quiet) {
  const t = timing.last = {lines: [].concat(lines), sent: performance.now(), mode: conn.mode, expect: expectedSecs([].concat(lines))};
  try {
    emit("expectmove", [].concat(lines));      // the pen on the screen sets off now (live.js), not at the next report
    const r = await api.gcode(lines);
    t.accepted = performance.now();
    if (S.status && S.status.state === "idle") { S.status.state = "moving"; emit("status"); }
    return r;
  } catch (e) {
    diag.log("cmd", `${t.lines.join(" ")}: failed after ${((performance.now() - t.sent) / 1000).toFixed(2)} s: ${e.message}`);
    if (!quiet) toast(e.message, "err");
    return null;
  }
}

// whose settings S.settings are: the connection they were read over ("demo", "ble PenPlotter Calm Robin", ...)
export const connKey = () => conn.mode + " " + (conn.label || "");
export async function loadSettings() {
  const from = connKey();
  try { S.settings = await api.settings(); }
  catch (e) { diag.log("error", `could not read the plotter's settings over ${conn.mode}: ${e.message}`); throw e; }
  S.settingsFrom = from;
  if (conn.mode !== "demo" && "logDetail" in S.settings) diag.setDetailed(+S.settings.logDetail === 1);      // the plotter's choice, for both logs
  S.paper.set({area: {w: S.settings.areaW, h: S.settings.areaH}, home: homeXY(S.settings)});
  emit("settings");
}
