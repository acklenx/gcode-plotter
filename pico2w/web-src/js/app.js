// Shared application state and the few actions every screen needs.
import {homeXY} from "./geom.js";
import {api} from "./api.js";
import {emit, toast, prefs} from "./util.js";

export const S = {
  online: false,
  status: null,
  settings: {areaW: 80, areaH: 80, stepsPerMmX: 54.1, stepsPerMmY: 54.1, maxSpeed: 8, drawSpeed: 8, startSpeed: 2.5, accel: 15, penUp: 60, penDown: 80, penSettleMs: 150, penRate: 70, endstops: 0},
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

export async function send(lines, quiet) {
  try {
    const r = await api.gcode(lines);
    if (S.status && S.status.state === "idle") { S.status.state = "moving"; emit("status"); }
    return r;
  } catch (e) {
    if (!quiet) toast(e.message, "err");
    return null;
  }
}

export async function loadSettings() {
  S.settings = await api.settings();
  S.paper.set({area: {w: S.settings.areaW, h: S.settings.areaH}, home: homeXY(S.settings)});
  emit("settings");
}
