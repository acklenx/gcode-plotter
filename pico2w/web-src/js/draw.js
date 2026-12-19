// Draw screen: load a file, place it, set up one pen per colour, and run it.
import {homeXY} from "./geom.js";
import {$, h, icon, toast, on, emit, fmtTime, fmtMm, segmented, download, debounce, confirmBox, dialog, clamp} from "./util.js";
import {S, moving, send, canJog} from "./app.js";
import {api, conn} from "./api.js";
import {importSvg} from "./svgimport.js";
import {makeDoc, serialise, deserialise, serialiseAll, deserialiseAll, isGroup, leavesOf, makeGroup} from "./doc.js";
import {buildPlan, layout} from "./plan.js";

let rotWhat, simTimer = null;

// ---------- the drawing is a stack of layers ----------
let idSeq = 1;
export const itemById = id => S.items.find(d => d.id === id) || null;
const newId = () => "L" + (idSeq++) + Math.random().toString(36).slice(2, 5);
// Every layer needs an id of its own, the ones inside groups too. fresh: give new ones throughout (a copy).
function giveIds(d, fresh) {
  if (fresh || !d.id) d.id = newId();
  if (isGroup(d)) for (const c of d.items) giveIds(c, fresh);
  return d;
}
// the layers of an item that can be moved about (everything except G-code files and pen changes)
const parts = d => leavesOf(d).filter(x => x.kind !== "pause");
const canMove = d => !!d && d.kind !== "pause" && parts(d).length > 0 && parts(d).every(x => x.kind !== "gcode");
// ---------- the rules: there is always a layer, and one layer is always selected ----------
// A blank layer is an empty sketch. It stands in when there is nothing else, and goes as soon as something real is added.
export const isBlank = d => !!d && d.kind === "shapes" && d.toolId === "sketch" && !d.shapes.length;
export const hasContent = () => S.items.some(d => !isBlank(d));
// A hidden layer stays in the stack but is left off the paper, out of the size and time, and is not drawn by the plotter.
export const shownItems = () => S.items.filter(d => !isBlank(d) && !d.hidden);
export const allHidden = () => hasContent() && !shownItems().length;
export function makeBlank() {
  const d = makeDoc("Sketch", "shapes", [], {unit: "mm", absolute: true});
  d.toolId = "sketch";
  d.values = {strokes: []};
  return d;
}
function tidy() {
  if (!S.items.some(d => d.kind !== "pause")) S.items.push(giveIds(makeBlank(), true));
  S.sels = S.sels.filter(id => itemById(id));
  if (!S.sel || !itemById(S.sel) || !S.sels.includes(S.sel)) {
    const pickable = S.items.filter(d => d.kind !== "pause");
    S.sel = S.sels[S.sels.length - 1] || pickable[pickable.length - 1].id;
    if (!S.sels.includes(S.sel)) S.sels = [S.sel];
  }
}
function changed() { tidy(); stopSim(); syncControls(); replan(); }

export function addItem(doc, {select = true, quiet = true, at = -1} = {}) {
  giveIds(doc, true);
  if (doc.kind !== "pause" && !isBlank(doc) && S.items.some(isBlank)) {       // something real arrives: the blank layers have done their job
    const before = at >= 0 ? S.items.slice(0, at).filter(isBlank).length : 0;
    S.items = S.items.filter(d => !isBlank(d));
    if (at >= 0) at -= before;
  }
  if (at >= 0 && at <= S.items.length) S.items.splice(at, 0, doc); else S.items.push(doc);
  if (select && doc.kind !== "pause") { S.sel = doc.id; S.sels = [doc.id]; }
  changed();
  emit("sel");
  if (!quiet) emit("goto-tab", "draw");
  return doc;
}
export function replaceItem(id, doc) {
  const i = S.items.findIndex(d => d.id === id);
  if (i < 0) return addItem(doc);
  doc.id = id;
  if (S.items[i].hidden) doc.hidden = true;      // changing a hidden layer does not bring it back
  S.items[i] = doc;
  changed();
  return doc;
}
export function removeItem(id) {
  const i = S.items.findIndex(d => d.id === id);
  if (i < 0) return;
  S.items.splice(i, 1);
  const wasSel = S.sels.includes(id) || S.sel === id;
  S.sels = S.sels.filter(x => x !== id);
  if (S.sel === id) {             // the layer that takes its place in the list is selected next
    const next = S.items.slice(i).find(d => d.kind !== "pause") || S.items.slice(0, i).reverse().find(d => d.kind !== "pause");
    S.sel = S.sels[S.sels.length - 1] || (next ? next.id : null);
    if (S.sel && !S.sels.includes(S.sel)) S.sels = [S.sel];
  }
  if (!hasContent()) { S.name = ""; S.projectId = null; }
  changed();
  if (wasSel) emit("sel");
}
export function moveItem(id, to) {
  const i = S.items.findIndex(d => d.id === id);
  if (i < 0) return;
  to = clamp(to, 0, S.items.length - 1);
  if (to === i) return;
  S.items.splice(to, 0, S.items.splice(i, 1)[0]);
  changed();
}
// mode "add" (Ctrl-click) puts a layer in or takes it out of the selection; "range" (Shift-click)
// selects everything from the main layer to this one; otherwise it becomes the only one selected.
export function selectItem(id, mode) {
  id = id && itemById(id) ? id : null;
  if (!id) return;                // one layer is always selected: there is no letting go, only picking another
  const before = S.sels.join() + "|" + S.sel;
  if (id && mode === "add") {
    S.sels = S.sels.includes(id) ? S.sels.filter(x => x !== id) : [...S.sels, id];
    S.sel = S.sels.includes(id) ? id : S.sels[S.sels.length - 1] || null;
  } else if (id && mode === "range" && S.sel) {
    const a = S.items.findIndex(d => d.id === S.sel), b = S.items.findIndex(d => d.id === id);
    S.sels = S.items.slice(Math.min(a, b), Math.max(a, b) + 1).filter(d => d.kind !== "pause").map(d => d.id);
    S.sel = id;
  } else { S.sel = id; S.sels = id ? [id] : []; }
  if (!S.sels.length) { S.sels = [id]; S.sel = id; }             // Ctrl-click on the only selected layer leaves it selected
  if (S.sels.join() + "|" + S.sel === before) return;
  if (!histApplying && hpos >= 0) { hist[hpos].sels = S.sels.slice(); hist[hpos].sel = S.sel; }     // an undo comes back to this selection
  syncControls();
  syncSel();
  renderDoc();
  emit("sel");
}
export function setItems(items, name = "") {
  S.items.length = 0;
  for (const d of items) { giveIds(d, true); S.items.push(d); }
  S.sel = null;
  S.sels = [];
  S.name = name;
  changed();
  emit("sel");
}
export const clearAll = () => setItems([]);
// Older callers: a drawing to add, or null to take the current layer away.
export function setDoc(doc, quiet) {
  if (doc) addItem(doc, {quiet});
  else if (S.doc) removeItem(S.doc.id);
}

// The box and handles round the selected layer.
function syncSel() {
  const boxes = (S.plan && S.plan.boxes) || {};
  const d = S.sel && itemById(S.sel), box = d ? boxes[d.id] : null, many = S.sels.length > 1;
  S.paper.set({selBox: box ? {...box, id: d.id, move: canMove(d), resize: !many && canMove(d) && parts(d).every(x => !x.exact)} : null,
    selMore: S.sels.filter(id => id !== S.sel && boxes[id]).map(id => ({...boxes[id], id})), dragT: null});
}

export function replan() {
  S.plan = shownItems().length ? buildPlan(shownItems(), S.settings) : null;
  if (S.plan && S.doc && S.plan.layerStatsOf) S.plan.layerStats = S.plan.layerStatsOf[S.doc.id] || [];
  S.paper.set({plan: S.plan, progress: null, simPen: null, ghost: null});
  syncSel();
  renderDoc();
  emit("doc-changed");
  recordSoon();
}
const replanSoon = debounce(replan, 60);

// ---------- pick, move and resize layers on the paper ----------
// Give a layer a fixed place (its present one) so it can be dragged about.
export function pinItem(d) {
  if (isGroup(d)) { let ok = true; for (const x of parts(d)) ok = !!pinItem(x) && ok; return ok; }
  if (d.place.fix) return d.place.fix;
  const lay = layout(d, {w: S.settings.areaW, h: S.settings.areaH});
  if (!lay) return null;
  d.place.fix = {k: lay.k, cx: (lay.box.x0 + lay.box.x1) / 2, cy: (lay.box.y0 + lay.box.y1) / 2};
  return d.place.fix;
}
// ---------- turn ----------
const rotNorm = a => { const v = ((a % 360) + 360) % 360; return Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) % 360 : +v.toFixed(2); };
const rotText = a => { const v = rotNorm(+a || 0); return v === 0 ? "0°: not turned" : v <= 180 ? v + "° to the left" : (360 - v) + "° to the right"; };
// Turn layers by deg degrees, anticlockwise (to the left) for a positive number.
//   what "layer": every selected layer, each about its own middle. A group turns as one.
//   what "all":   the whole drawing, about the middle of everything on the paper.
// A layer that is fitted to the paper (never moved by hand) and turned on its own is fitted again; anything else keeps its size and place.
// The middle of a box moves when its contents are turned. So that left and then right comes back to the start, turns that follow
// one another with nothing else changed in between all go about the first turn's middle.
let turnMemo = {sig: "", piv: {}};
const turnSig = () => JSON.stringify(S.items.flatMap(leavesOf).filter(x => x.place).map(x => [x.id, x.place.rot, x.place.fix || 0, x.place.mirX, x.place.mirY, x.place.size, x.place.align]));
export function rotateItems(deg, what = "layer") {
  if (turnMemo.sig !== turnSig()) turnMemo = {sig: "", piv: {}};
  const about = (key, make) => turnMemo.piv[key] || (turnMemo.piv[key] = make());
  const area = {w: S.settings.areaW, h: S.settings.areaH}, boxes = (S.plan && S.plan.boxes) || {};
  const tops = (what === "all" ? S.items : (S.sels.length ? S.sels : [S.sel]).map(itemById)).filter(canMove);
  if (!tops.length || !deg) return 0;
  const mid = b => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const turnLeaf = (x, pivot) => {
    const sign = !!x.place.mirX !== !!x.place.mirY ? -1 : 1;      // a mirrored layer is stored turned the other way
    if (!pivot) { x.place.rot = rotNorm((+x.place.rot || 0) + sign * deg); return; }
    if (!pinItem(x)) return;
    const l0 = layout(x, area), p0 = mid(l0.box), src = l0.inv(p0);      // the point of the drawing that is at the box's middle now
    x.place.rot = rotNorm((+x.place.rot || 0) + sign * deg);
    const a = deg * Math.PI / 180, dx = p0[0] - pivot[0], dy = p0[1] - pivot[1];
    const want = [pivot[0] + dx * Math.cos(a) - dy * Math.sin(a), pivot[1] + dx * Math.sin(a) + dy * Math.cos(a)];
    const got = layout(x, area).map(src);                                  // where that point went: put it where it belongs
    x.place.fix.cx += want[0] - got[0]; x.place.fix.cy += want[1] - got[1];
    x.draft = false;
  };
  if (what === "all") {
    const bs = tops.map(d => boxes[d.id]).filter(Boolean);
    if (!bs.length) return 0;
    const pivot = about("all", () => [(Math.min(...bs.map(b => b.x0)) + Math.max(...bs.map(b => b.x1))) / 2, (Math.min(...bs.map(b => b.y0)) + Math.max(...bs.map(b => b.y1))) / 2]);
    const alone = tops.length === 1 && !isGroup(tops[0]) && !tops[0].place.fix && !tops[0].absolute;
    for (const d of tops) for (const x of parts(d)) turnLeaf(x, alone ? null : pivot);
  } else {
    for (const d of tops) {
      const fitted = !isGroup(d) && !d.place.fix && !d.absolute;
      for (const x of parts(d)) turnLeaf(x, fitted ? null : boxes[d.id] ? about(d.id, () => mid(boxes[d.id])) : null);
    }
  }
  turnMemo.sig = turnSig();
  syncControls();
  replan();
  return tops.length;
}
// ---------- arrange: align, distribute, match size, duplicate, nudge ----------
// The selected layers that can be moved, each with its present box.
function movable() {
  const boxes = (S.plan && S.plan.boxes) || {};
  return S.sels.map(itemById).filter(d => canMove(d) && boxes[d.id] && pinItem(d)).map(d => ({d, b: boxes[d.id]}));
}
// A group moves and scales as one: each layer in it is moved or scaled about the same point.
const shift = (d, dx, dy) => { for (const x of parts(d)) { x.place.fix.cx += dx; x.place.fix.cy += dy; x.draft = false; } };
const scaleAbout = (d, ax, ay, f) => { for (const x of parts(d)) { const fx = x.place.fix; fx.cx = ax + (fx.cx - ax) * f; fx.cy = ay + (fx.cy - ay) * f; fx.k *= f; x.draft = false; } };
// what: left | centre | right | top | middle | bottom. to: "paper", or "selection" (with one layer selected the paper is used).
export function alignItems(what, to = "selection") {
  const m = movable();
  if (!m.length) return 0;
  const paper = to === "paper" || m.length < 2, A = S.settings;
  const x0 = paper ? 0 : Math.min(...m.map(e => e.b.x0)), x1 = paper ? A.areaW : Math.max(...m.map(e => e.b.x1));
  const y0 = paper ? 0 : Math.min(...m.map(e => e.b.y0)), y1 = paper ? A.areaH : Math.max(...m.map(e => e.b.y1));
  for (const {d, b} of m) {
    if (what === "left") shift(d, x0 - b.x0, 0);
    else if (what === "right") shift(d, x1 - b.x1, 0);
    else if (what === "centre") shift(d, (x0 + x1) / 2 - (b.x0 + b.x1) / 2, 0);
    else if (what === "bottom") shift(d, 0, y0 - b.y0);
    else if (what === "top") shift(d, 0, y1 - b.y1);
    else if (what === "middle") shift(d, 0, (y0 + y1) / 2 - (b.y0 + b.y1) / 2);
  }
  replan();
  return m.length;
}
// axis "x" (across) or "y" (down the page). how:
//   even     equal gaps between the layers, keeping the two outer ones where they are
//   paper    equal gaps, spread from one edge of the paper to the other
//   spread   3 mm more between each; tighten: 3 mm less; touch: edge to edge; overlap: each a quarter over the next
export function distributeItems(axis, how) {
  const m = movable();
  if (m.length < 2) return 0;
  const lo = axis === "x" ? "x0" : "y0", hi = axis === "x" ? "x1" : "y1", size = e => e.b[hi] - e.b[lo];
  m.sort((p, q) => (p.b[lo] + p.b[hi]) - (q.b[lo] + q.b[hi]));
  const total = m.reduce((t, e) => t + size(e), 0), n = m.length;
  const start0 = Math.min(...m.map(e => e.b[lo])), end0 = Math.max(...m.map(e => e.b[hi]));
  const full = axis === "x" ? S.settings.areaW : S.settings.areaH;
  let gap, start;
  if (how === "even") { gap = (end0 - start0 - total) / (n - 1); start = start0; }
  else if (how === "paper") { gap = (full - total) / (n - 1); start = 0; }
  else {
    const cur = (m[n - 1].b[lo] - m[0].b[hi] - m.slice(1, -1).reduce((t, e) => t + size(e), 0)) / (n - 1);     // the average gap now
    gap = how === "spread" ? cur + 3 : how === "tighten" ? cur - 3 : how === "touch" ? 0 : -0.25 * total / n;
    start = (start0 + end0) / 2 - (total + gap * (n - 1)) / 2;                                                  // about the middle of the group
  }
  let at = start;
  for (const e of m) {
    const d = at - e.b[lo];
    shift(e.d, axis === "x" ? d : 0, axis === "x" ? 0 : d);
    at += size(e) + gap;
  }
  replan();
  return n;
}
// Make every selected layer as wide (or as tall) as the main one.
export function matchSize(dim) {
  const m = movable(), main = m.find(e => e.d.id === S.sel);
  if (m.length < 2 || !main) return 0;
  const want = dim === "w" ? main.b.w : main.b.h;
  for (const {d, b} of m) { const have = dim === "w" ? b.w : b.h; if (d !== main.d && parts(d).every(x => !x.exact) && have > 0.01) scaleAbout(d, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, want / have); }
  replan();
  return m.length;
}
export function nudgeItems(dx, dy) {
  const m = movable();
  for (const {d} of m) shift(d, dx, dy);
  if (m.length) replan();
  return m.length;
}
export function centreOnPaper() {
  const m = movable();
  if (!m.length) return 0;
  const cx = (Math.min(...m.map(e => e.b.x0)) + Math.max(...m.map(e => e.b.x1))) / 2, cy = (Math.min(...m.map(e => e.b.y0)) + Math.max(...m.map(e => e.b.y1))) / 2;
  for (const {d} of m) shift(d, S.settings.areaW / 2 - cx, S.settings.areaH / 2 - cy);
  replan();
  return m.length;
}
export function duplicateItems() {
  const src = S.sels.map(itemById).filter(d => d && d.kind !== "pause");
  if (!src.length) return 0;
  const made = [];
  for (const d of src) {
    if (canMove(d)) pinItem(d);
    const c = giveIds(deserialise(JSON.parse(JSON.stringify(serialise(d)))), true);
    if (canMove(c)) shift(c, 4, -4);
    S.items.splice(S.items.indexOf(d) + 1, 0, c);
    made.push(c.id);
  }
  S.sels = made; S.sel = made[made.length - 1];
  changed();
  emit("sel");
  return made.length;
}
// ---------- try an arrangement before keeping it ----------
// Everything the arrange commands can change: the stack, the selection and where each layer sits.
export function snapshot() {
  return {items: S.items.slice(), sels: S.sels.slice(), sel: S.sel,
    at: S.items.flatMap(leavesOf).filter(x => x.place).map(x => ({x, had: "fix" in x.place, fix: x.place.fix ? {...x.place.fix} : x.place.fix, draft: x.draft}))};
}
export function restore(snap) {
  S.items = snap.items.slice(); S.sels = snap.sels.slice(); S.sel = snap.sel;
  for (const {x, had, fix, draft} of snap.at) { if (had) x.place.fix = fix ? {...fix} : fix; else delete x.place.fix; if (draft === undefined) delete x.draft; else x.draft = draft; }
  changed();
  emit("sel");
}
// ---------- undo and redo ----------
// Each change to the drawing (a layer added, moved, resized, recoloured, grouped, deleted, retyped)
// is kept as a step. Changes that follow each other within a moment count as one step.
const HIST_MAX = 60;
let hist = [], hpos = -1, histHold = false, histApplying = false;
const idsOf = d => (isGroup(d) ? [d.id, d.items.map(idsOf)] : [d.id, d.draft ? 1 : 0]);
function setIds(d, t) { d.id = t[0]; if (isGroup(d)) d.items.forEach((c, i) => setIds(c, t[1][i])); else d.draft = !!t[1]; }
const histState = () => ({key: JSON.stringify({d: S.items.map(serialise), ids: S.items.map(idsOf), name: S.name}), sels: S.sels.slice(), sel: S.sel});
export function recordHistory() {
  if (histHold || histApplying) return;
  const st = histState();
  if (hpos >= 0 && hist[hpos].key === st.key) { hist[hpos].sels = st.sels; hist[hpos].sel = st.sel; return; }
  hist.length = hpos + 1;
  hist.push(st);
  while (hist.length > HIST_MAX || (hist.length > 2 && hist.reduce((t, h) => t + h.key.length, 0) > 3e7)) hist.shift();
  hpos = hist.length - 1;
  emit("history");
}
const recordSoon = debounce(recordHistory, 250);
// while an arrangement is only being tried, nothing is kept as a step
export function holdHistory(v) { histHold = !!v; if (!v) recordHistory(); }
// what is on the paper now becomes the starting point (a drawing that was opened or restored)
export function resetHistory() { hist = []; hpos = -1; recordHistory(); }
export const canUndo = () => hpos > 0, canRedo = () => hpos < hist.length - 1;
function histGo(to) {
  const st = hist[to], o = JSON.parse(st.key);
  hpos = to;
  histApplying = true;
  try {
    const items = o.d.map(deserialise);
    items.forEach((d, i) => setIds(d, o.ids[i]));
    S.items = items;
    S.name = o.name || "";
    S.sels = st.sels.filter(id => itemById(id));
    S.sel = S.sels.includes(st.sel) ? st.sel : S.sels[S.sels.length - 1] || null;
    if (!S.items.length) S.projectId = null;
    changed();
    emit("sel");
    emit("restored");
  } finally { histApplying = false; }
  emit("history");
}
export function undo() { recordHistory(); if (!canUndo()) return false; histGo(hpos - 1); return true; }
export function redo() { recordHistory(); if (!canRedo()) return false; histGo(hpos + 1); return true; }
// ---------- copy, cut and paste layers ----------
// The copied layers are kept as text in the same form as a shared drawing file, so they can
// be pasted into another tab or window of the app as well.
let clip = "";
export function copyText() {
  const src = S.items.filter(d => S.sels.includes(d.id) && d.kind !== "pause");      // in drawing order
  if (!src.length) return "";
  for (const d of src) if (canMove(d)) pinItem(d);                                    // so they come back in the same place
  clip = JSON.stringify({format: "penplotter-drawing", clip: true, name: src[0].name, data: serialiseAll(src, src[0].name)});
  try { localStorage.setItem("plotter.clip", clip); } catch (e) { /* private mode */ }
  return clip;
}
export const hasClip = () => { if (!clip) { try { clip = localStorage.getItem("plotter.clip") || ""; } catch (e) { /* none */ } } return !!clip; };
// Pasted layers go straight below the selected layer in the stack (or at the end), and become the selection.
export function pasteText(text) {
  let o;
  try { o = JSON.parse(text || (hasClip() ? clip : "")); } catch (e) { return 0; }
  if (!o || o.format !== "penplotter-drawing" || !o.data) return 0;
  let items;
  try { items = deserialiseAll(o.data); } catch (e) { return 0; }
  const sel = S.sel ? S.items.findIndex(d => d.id === S.sel) : -1;
  let at = sel >= 0 ? sel + 1 : S.items.length;
  const made = [];
  for (const c of items) {
    // straight on top of a layer that is already there it could not be seen: step it aside a little
    const here = S.items.flatMap(leavesOf), mine = parts(c)[0];
    const twin = mine && mine.place.fix && here.some(d => d.place && d.place.fix && Math.abs(d.place.fix.cx - mine.place.fix.cx) < 0.01 && Math.abs(d.place.fix.cy - mine.place.fix.cy) < 0.01 && d.name === mine.name);
    if (twin && canMove(c)) shift(c, 4, -4);
    giveIds(c, true);
    S.items.splice(at++, 0, c);
    made.push(c.id);
  }
  if (!made.length) return 0;
  S.sels = made; S.sel = made[made.length - 1];
  changed();
  emit("sel");
  return made.length;
}

// ---------- group and ungroup ----------
// The selected layers become one item, sitting where the first of them was in the stack.
export function groupSelected() {
  const src = S.items.filter(d => S.sels.includes(d.id));
  if (src.length < 2) return 0;
  const at = S.items.indexOf(src[0]);
  S.items = S.items.filter(d => !src.includes(d));
  const g = giveIds(makeGroup(src));
  if (src.every(d => d.hidden)) g.hidden = true;      // a group is shown or hidden as one: hidden only if all of it was
  for (const d of src) delete d.hidden;
  S.items.splice(Math.min(at, S.items.length), 0, g);
  S.sels = [g.id]; S.sel = g.id;
  changed();
  emit("sel");
  return src.length;
}
// Opens the selected groups one level: what was inside takes the group's place and stays selected.
export function ungroupSelected() {
  const gs = S.items.filter(d => S.sels.includes(d.id) && isGroup(d));
  if (!gs.length) return 0;
  const sel = S.sels.filter(id => !gs.some(g => g.id === id));
  for (const g of gs) { if (g.hidden) for (const c of g.items) c.hidden = true;
    S.items.splice(S.items.indexOf(g), 1, ...g.items); sel.push(...g.items.filter(c => c.kind !== "pause").map(c => c.id)); }
  S.sels = sel; S.sel = sel[sel.length - 1] || null;
  changed();
  emit("sel");
  return gs.length;
}

// Deleting waits half a second before it works again, so a second press that was meant for the layer just removed does not take the next one.
let lastRemove = 0;
export function removeSelected() {
  if (Date.now() - lastRemove < 500) return false;
  lastRemove = Date.now();
  for (const id of [...S.sels]) removeItem(id);
  return true;
}
// Show or hide layers: the ones given, or every layer. Returns how many changed.
export function setHidden(ids, hide) {
  const ds = (ids ? ids.map(itemById) : S.items).filter(d => d && !isBlank(d) && !!d.hidden !== !!hide);
  for (const d of ds) { if (hide) d.hidden = true; else delete d.hidden; }
  if (ds.length) changed();
  return ds.length;
}
// a new blank layer straight after the selected one, selected
export function addBlankLayer() {
  const i = S.items.findIndex(d => d.id === S.sel), d = giveIds(makeBlank(), true);
  S.items.splice(i >= 0 ? i + 1 : S.items.length, 0, d);
  S.sel = d.id; S.sels = [d.id];
  changed();
  emit("sel");
  return d;
}

function hitItem(x, y, tol) {
  const plan = S.plan;
  if (!plan) return null;
  for (let i = plan.strokes.length - 1; i >= 0; i--) {
    const p = plan.strokes[i].pts;
    for (let j = 1; j < p.length; j++) {
      const ax = p[j - 1][0], ay = p[j - 1][1], dx = p[j][0] - ax, dy = p[j][1] - ay, L = dx * dx + dy * dy;
      const t = L ? clamp(((x - ax) * dx + (y - ay) * dy) / L, 0, 1) : 0;
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= tol) return plan.strokes[i].item;
    }
  }
  return null;
}
function initPicker() {
  let drag = null;
  S.paper.picker = {
    // tol: how close (mm) counts as on a line; grab: how close counts as on a corner handle
    down(x, y, tol, grab, add) {
      const sb = S.paper.selBox, sel = S.sel && itemById(S.sel);
      if (sb && sel && sb.resize) {
        for (const [cx, cy, ax, ay] of [[sb.x0, sb.y0, sb.x1, sb.y1], [sb.x1, sb.y0, sb.x0, sb.y1], [sb.x1, sb.y1, sb.x0, sb.y0], [sb.x0, sb.y1, sb.x1, sb.y0]]) {
          if (Math.hypot(x - cx, y - cy) <= grab && pinItem(sel)) {
            drag = {type: "resize", d: sel, ax, ay, r0: Math.max(0.5, Math.hypot(cx - ax, cy - ay)), s: 1, box: {...sb}};
            return true;
          }
        }
      }
      let id = hitItem(x, y, tol);
      // anywhere inside the box of a selected layer takes hold of it
      if (!id) { const inb = [sb, ...(S.paper.selMore || [])].find(q => q && x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1); if (inb) id = inb.id; }
      if (!id) return false;
      if (add) { selectItem(id, "add"); return true; }                 // Ctrl- or Shift-click: in or out of the selection
      if (!S.sels.includes(id)) selectItem(id);
      else if (id !== S.sel) { S.sel = id; syncSel(); syncControls(); emit("sel"); }
      const d = itemById(id);
      if (!canMove(d) || !pinItem(d)) return true;
      // everything selected moves together
      const all = S.sels.map(itemById).filter(m => canMove(m) && pinItem(m));
      drag = {type: "move", d, all, x0: x, y0: y, dx: 0, dy: 0, box: {...S.paper.selBox}, more: (S.paper.selMore || []).map(b => ({...b}))};
      return true;
    },
    move(x, y) {
      if (!drag) return;
      const b = drag.box;
      if (drag.type === "move") {
        drag.dx = x - drag.x0; drag.dy = y - drag.y0;
        const sh = q => ({...q, x0: q.x0 + drag.dx, x1: q.x1 + drag.dx, y0: q.y0 + drag.dy, y1: q.y1 + drag.dy});
        S.paper.set({dragT: {id: drag.d.id, ids: drag.all.map(m => m.id), s: 1, ax: 0, ay: 0, dx: drag.dx, dy: drag.dy}, selBox: sh(b), selMore: drag.more.map(sh)});
      } else {
        const s = drag.s = clamp(Math.hypot(x - drag.ax, y - drag.ay) / drag.r0, 3 / Math.max(b.w, b.h, 0.01), 50);
        const f = v => drag.ax + (v - drag.ax) * s, g = v => drag.ay + (v - drag.ay) * s;
        const xs = [f(b.x0), f(b.x1)], ys = [g(b.y0), g(b.y1)];
        S.paper.set({dragT: {id: drag.d.id, s, ax: drag.ax, ay: drag.ay, dx: 0, dy: 0},
          selBox: {...b, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys)}});
      }
    },
    up() {
      if (!drag) return;
      const {d, type} = drag;
      if (type === "move" && (Math.abs(drag.dx) > 0.05 || Math.abs(drag.dy) > 0.05)) for (const m of drag.all) shift(m, drag.dx, drag.dy);
      if (type === "resize" && Math.abs(drag.s - 1) > 0.002) scaleAbout(d, drag.ax, drag.ay, drag.s);
      drag = null;
      replan();
      syncControls();
    },
  };
}

export async function loadFile(file) {
  try {
    const text = await file.text();
    const name = file.name.replace(/(\.plot)?\.[^.]+$/, "");
    loadText(text, name, /\.svg$/i.test(file.name));
  } catch (e) { toast(e.message, "err"); }
}

// A drawing file holds every layer, so it can be handed to someone else and carried on with.
export async function shareDrawing() {
  if (!hasContent()) return;
  const name = S.name || S.doc.name || "Drawing";
  const text = JSON.stringify({format: "penplotter-drawing", name, updated: Date.now(), data: serialiseAll(S.items, name)});
  const fname = name.replace(/[^\w .-]+/g, "_") + ".plot.json";
  try {
    const file = new File([text], fname, {type: "application/json"});
    if (navigator.canShare && navigator.canShare({files: [file]})) { await navigator.share({files: [file], title: name}); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  download(fname, text, "application/json");
  toast("Saved " + fname + ": send that file, and it opens with every layer");
}

export function loadText(text, name, forceSvg) {
  try {
    if (!forceSvg && /^\s*\{/.test(text)) {                       // a shared drawing file: its layers join the drawing
      let o;
      try { o = JSON.parse(text); } catch (e) { throw new Error("That file is not a drawing this app can read."); }
      if (!o || !o.data) throw new Error("That file is not a drawing this app can read.");
      const items = deserialiseAll(o.data);
      const empty = !hasContent();
      for (const d of items) addItem(d, {select: false});
      if (empty && o.name) S.name = o.name;
      replan();
      toast(`${empty ? "Opened" : "Added"} ${o.name || name}: ${items.length} layer${items.length === 1 ? "" : "s"}`, "ok");
      emit("goto-tab", "draw");
      return;
    }
    if (forceSvg || /<svg[\s>]/i.test(text.slice(0, 6000))) {
      const r = importSvg(text, $("svghost"));
      if (!r.shapes.length) throw new Error("No outlines found in that SVG. Text has to be converted to paths first.");
      addItem(makeDoc(name, "svg", r.shapes, {skipped: r.skipped}), {quiet: false});
    } else {
      const lines = text.split(/\r?\n/).map(l => l.split(";")[0].replace(/\([^)]*\)/g, "").trim()).filter(Boolean);
      if (!lines.some(l => /^[GM]\d/i.test(l))) throw new Error("That file has no G-code or SVG in it.");
      if (lines.some(l => l.length >= 96)) throw new Error("Some G-code lines are too long for the plotter (95 characters at most).");
      addItem({name, kind: "gcode", gcode: lines, shapes: [], layers: [], place: {}}, {quiet: false});
    }
  } catch (e) { toast(e.message, "err"); }
}

function syncControls() {
  const doc = S.doc;
  $("docArea").hidden = !hasContent();
  document.querySelector(".app").classList.toggle("hasdoc", hasContent());
  if (!doc) { $("placeCard").hidden = $("layersCard").hidden = true; return; }
  const isG = doc.kind === "gcode" || isGroup(doc);       // nothing to set for these: a group is opened to change its layers
  $("placeCard").hidden = isG;
  $("layersCard").hidden = isG;
  if (isG) return;
  const pl = doc.place, pinned = !!pl.fix || !!doc.absolute;
  $("size").value = pl.size; $("sizeOut").textContent = doc.exact ? "true size" : pinned ? "set by hand" : pl.size + "%";
  $("size").disabled = !!doc.exact;
  $("placeNote").hidden = !pinned;
  $("rotNow").textContent = "This layer is turned " + rotText(pl.rot) + ".";
  $("mirX").checked = pl.mirX; $("mirY").checked = pl.mirY;
  $("margin").value = pl.margin; $("joinTol").value = pl.joinTol; const words = doc.toolId === "text";      // text is always written in reading order
  $("optimize").checked = pl.optimise && !words; $("optimize").disabled = words;
  $("optimizeLabel").textContent = words ? "Shortest pen-up travel (off for text: written in reading order)" : "Shortest pen-up travel";
  for (const b of $("alignGrid").children) b.setAttribute("aria-checked", b.dataset.align === pl.align ? "true" : "false");
  renderLayers();
}

function stat(label, value) { return h("div", {class: "stat"}, h("span", {text: label}), h("b", {text: value})); }

function renderDoc() {
  const doc = S.doc, plan = S.plan;
  const real = S.items.filter(d => d.kind !== "pause");
  $("stageTitle").textContent = !doc ? "Nothing loaded" : S.name || (real.length > 1 ? `${real.length} layers` : doc.name);
  if (!doc) { $("stageInfo").textContent = ""; updateButtons(); return; }
  $("docName").textContent = real.length > 1 ? `${S.name || "Drawing"}: ${doc.name}` : doc.name;
  const st = $("docStats"), note = $("docNote");
  let warn = "";
  if (!plan) {
    st.replaceChildren();
    warn = allHidden() ? "Every layer is hidden. Show one to draw it." : "The margin leaves no room on the paper.";
    $("stageInfo").textContent = "";
  } else {
    const b = plan.box;
    st.replaceChildren(
      stat("Size", b ? `${Math.round(b.w)} × ${Math.round(b.h)} mm` : "-"),
      stat("Time", fmtTime(plan.seconds)),
      stat("Pen down", fmtMm(plan.drawMm)),
      stat("Lifts", String(plan.lifts)));
    $("stageInfo").textContent = (b ? `${Math.round(b.w)}×${Math.round(b.h)} mm · ` : "") + fmtTime(plan.seconds);
    const A = S.settings;
    if (b && (b.x0 < -0.05 || b.y0 < -0.05 || b.x1 > A.areaW + 0.05 || b.y1 > A.areaH + 0.05))
      warn = `This goes outside the ${A.areaW} × ${A.areaH} mm drawing area. It may hit an end stop.`;
    else if (!plan.strokes.length) warn = "Nothing to draw: every colour is switched off.";
    else if (doc.kind === "gcode") warn = real.length > 1 ? "The G-code layer is sent exactly as written, without scaling or moving." : "G-code is sent exactly as written, without scaling.";
    else if (doc.skipped) warn = `${doc.skipped} text or image item${doc.skipped > 1 ? "s were" : " was"} left out. Convert text to paths to draw it.`;
    // per-layer length readouts
    doc.layers.forEach((l, i) => {
      const el = document.querySelector(`.layermeta[data-i="${i}"]`), ls = (plan.layerStats || [])[i];
      if (el) el.textContent = ls ? fmtMm(ls.mm) : "off";
    });
  }
  note.textContent = warn;
  updateButtons();
}

function updateButtons() {
  const ready = S.plan && S.plan.lines.length && S.plan.strokes.length;
  const cant = !ready || moving() || !S.status || S.status.state !== "idle";
  $("startBtn").disabled = cant;
  const demo = conn.mode === "demo";
  $("goBtn").disabled = demo ? !ready : cant;
  $("goLabel").textContent = demo ? "Preview" : "Draw";
  $("goBtn").title = demo ? "No plotter connected: play the drawing through line by line" : "Start drawing on the plotter";
  $("frameBtn").disabled = !S.plan || !S.plan.box || !canJog() || (S.status && S.status.state !== "idle");
  $("exportBtn").disabled = !ready;
  $("shareBtn").disabled = !hasContent();
  $("saveBtn").disabled = !hasContent();
  $("newBtn").disabled = !hasContent();
}

// ---------- layers (one pen per colour) ----------
function numField(label, value, attrs, onInput) {
  const input = h("input", {type: "number", inputmode: "decimal", value, ...attrs});
  input.addEventListener("input", () => { const v = parseFloat(input.value); if (isFinite(v)) onInput(v); });
  return h("label", {}, label, input);
}

function renderLayers() {
  const doc = S.doc, box = $("layers");
  if (!doc || doc.kind === "gcode" || isGroup(doc)) { box.replaceChildren(); return; }
  const st = S.settings;
  box.replaceChildren(...doc.layers.map((l, i) => {
    const name = h("input", {class: "layername", type: "text", value: l.name, "aria-label": "Pen name for " + l.color, maxlength: 24});
    name.addEventListener("change", () => { l.name = name.value.trim() || l.name; replanSoon(); });
    const onSw = h("input", {type: "checkbox", checked: l.on, "aria-label": `Draw ${l.name}`});
    const card = h("div", {class: "layer" + (l.on ? "" : " off")});
    onSw.addEventListener("change", () => { l.on = onSw.checked; card.classList.toggle("off", !l.on); replan(); });
    const move = d => { const j = i + d; if (j < 0 || j >= doc.layers.length) return; [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]]; renderLayers(); replan(); };
    const fillSel = h("select", {"aria-label": "Fill style for " + l.name},
      ...[["none", "Outline only"], ["hatch", "Hatch fill"], ["cross", "Cross-hatch"], ["solid", "Solid fill"]].map(([v, t]) => h("option", {value: v, selected: l.fill === v}, t)));
    fillSel.addEventListener("change", () => { l.fill = fillSel.value; if (l.fill === "solid") l.spacing = Math.min(l.spacing, 0.4); renderLayers(); replan(); });
    const pauseSw = h("input", {type: "checkbox", checked: l.pause});
    pauseSw.addEventListener("change", () => { l.pause = pauseSw.checked; replan(); });
    const hasFill = doc.shapes.some(sh => sh.fill === l.color && sh.subs.some(s => s.closed));
    card.append(
      h("div", {class: "layerhead"},
        h("span", {class: "swatch", style: {background: l.color}}),
        name,
        h("span", {class: "layermeta", "data-i": i}),
        h("button", {type: "button", class: "iconbtn", "aria-label": `Draw ${l.name} earlier`, disabled: i === 0, onclick: () => move(-1)}, icon("up")),
        h("button", {type: "button", class: "iconbtn", "aria-label": `Draw ${l.name} later`, disabled: i === doc.layers.length - 1, onclick: () => move(1)}, icon("down")),
        h("label", {class: "switch"}, onSw, h("span", {class: "track"}))),
      h("div", {class: "layerbody"},
        numField("Speed mm/s", l.speed, {min: 0.5, max: st.maxSpeed, step: 0.5}, v => { l.speed = clamp(v, 0.5, st.maxSpeed); replanSoon(); }),
        numField("Pen angle °", l.angle, {min: -90, max: 270, step: 1, title: "A larger or smaller angle presses harder, depending on your pen holder"}, v => { l.angle = clamp(v, -90, 270); replanSoon(); }),
        numField("Passes", l.passes, {min: 1, max: 5, step: 1}, v => { l.passes = clamp(Math.round(v), 1, 5); replanSoon(); }),
        hasFill ? h("label", {}, "Filled shapes", fillSel) : null,
        hasFill && l.fill !== "none" ? numField("Line gap mm", l.spacing, {min: 0.2, max: 10, step: 0.1}, v => { l.spacing = clamp(v, 0.2, 10); replanSoon(); }) : null,
        hasFill && l.fill !== "none" ? numField("Hatch angle °", l.hatchAngle, {min: 0, max: 180, step: 5}, v => { l.hatchAngle = v; replanSoon(); }) : null,
        doc.layers.length > 1 ? h("label", {class: "switch"}, pauseSw, h("span", {class: "track"}), h("span", {text: "Pause first to change the pen"})) : null));
    return card;
  }));
}

// ---------- preview animation ----------
function stopSim() {
  if (simTimer) cancelAnimationFrame(simTimer);
  simTimer = null;
  if (S.paper) S.paper.set({progress: null, simPen: null});
  const b = $("simBtn");
  if (b) b.replaceChildren(icon("play"));
}
// Send the drawing to the plotter and start it. Used by both Start buttons.
async function startDrawing() {
  let plan = S.plan;
  if (!plan && allHidden()) { toast("Every layer is hidden: show one first", "err"); return; }
  if (!plan || moving()) return;
  // More than one colour, or a pen change: one pen for all of it, or stop for each colour?
  const real = shownItems(), asWritten = real.length === 1 && real[0].kind === "gcode";
  const colours = new Set(plan.strokes.map(s => s.color).filter(Boolean)).size, stops = plan.lines.filter(l => /^M0(\s|$)/.test(l)).length;
  if (!asWritten && (colours > 1 || stops > 0)) {
    const how = await dialog({title: "One colour or in colour?", body: [
      h("p", {text: colours > 1 ? `This drawing has ${colours} colours.` : "This drawing has a pen change in it."}),
      h("p", {}, h("b", {text: "One colour: "}), "everything is drawn with the pen that is in the holder now, without stopping."),
      h("p", {}, h("b", {text: "In colour: "}), "the plotter stops before each new colour, lifts the pen and waits where it is while you change the pen.")],
      buttons: [{label: "Cancel", value: null, kind: "ghost"}, {label: "One colour", value: "mono"}, {label: "In colour", value: "color", kind: "primary"}]});
    if (!how) return;
    plan = buildPlan(real, {...S.settings, penMode: how}) || plan;
  }
  if (S.status && !S.status.homed && !(await confirmBox("Home is not set", "The plotter does not know where the paper corner is yet. Draw from where the pen is now?", "Draw from here"))) return;
  stopSim();
  S.uploading = true;
  S.uploadFrac = 0;
  emit("status");
  try {
    await api.runJob(S.name || S.doc.name || "Drawing", plan.lines, f => { S.uploadFrac = f; });
    emit("job-started", {name: S.name || S.doc.name || "Drawing", lines: plan.lines});
    S.paper.set({progress: 0});
  } catch (e) { toast("Could not start: " + e.message, "err"); }
  S.uploading = false;
}

export function initDraw() {
  initPicker();
  // layers can be picked up on the paper from the Draw and Upload screens
  on("tab", name => { const edit = name === "create" || name === "draw"; S.paper.pick = edit; $("paperWrap").classList.toggle("editmode", edit); });
  rotWhat = segmented($("rotWhat"), "what", () => {});
  const turn = deg => { if (!rotateItems(deg, $("rotWhat").querySelector("[aria-checked=true]").dataset.what)) toast("Nothing here can be turned.", "err"); };
  const anyAngle = () => { const v = Math.abs(+$("rotAngle").value); return v > 0 && v <= 360 ? v : (toast("Type an angle between 1 and 360 first.", "err"), 0); };
  $("rotL90").onclick = () => turn(90);
  $("rotR90").onclick = () => turn(-90);
  $("rotL").onclick = () => { const v = anyAngle(); if (v) turn(v); };
  $("rotR").onclick = () => { const v = anyAngle(); if (v) turn(-v); };
  const grid = $("alignGrid");
  const names = {t: "top", c: "middle", b: "bottom"}, cols = {l: "left", c: "centre", r: "right"};
  for (const y of "tcb") for (const x of "lcr") {
    grid.append(h("button", {type: "button", role: "radio", "data-align": x + y, "aria-checked": "false", "aria-label": `${names[y]} ${cols[x]}`,
      onclick: () => { const d = S.doc; d.place.align = x + y; delete d.place.fix; d.absolute = false; syncControls(); replan(); }}));
  }
  const bind = (id, key, conv = Number) => $(id).addEventListener("input", e => {
    if (!S.doc) return;
    S.doc.place[key] = e.target.type === "checkbox" ? e.target.checked : conv(e.target.value) || 0;
    // the size and margin controls fit the layer to the paper again, undoing any dragging
    if (id === "size" || id === "margin") { delete S.doc.place.fix; S.doc.absolute = false; $("placeNote").hidden = true; }
    if (id === "size") $("sizeOut").textContent = e.target.value + "%";
    replanSoon();
  });
  bind("size", "size"); bind("mirX", "mirX"); bind("mirY", "mirY"); bind("margin", "margin"); bind("joinTol", "joinTol"); bind("optimize", "optimise");

  const drop = $("drop"), file = $("file");
  drop.onclick = () => file.click();
  $("openFile").onclick = () => file.click();
  file.onchange = () => { if (file.files[0]) loadFile(file.files[0]); file.value = ""; };
  // dropping a file anywhere on the page works
  let depth = 0;
  window.addEventListener("dragenter", e => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) { depth++; drop.classList.add("over"); } });
  window.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; drop.classList.remove("over"); } });
  window.addEventListener("dragover", e => e.preventDefault());
  window.addEventListener("drop", e => {
    e.preventDefault();
    depth = 0;
    drop.classList.remove("over");
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (!f) return;
    if (/^image\/(png|jpe?g|webp|gif)/.test(f.type)) emit("photo", f);
    else loadFile(f);
  });

  $("closeDoc").onclick = () => setDoc(null, true);
  $("newBtn").onclick = async () => { if (await confirmBox("Start a new drawing?", "Every layer on the paper is removed. Saved drawings are kept.", "New drawing", "danger")) clearAll(); };
  $("openDemos").onclick = () => emit("goto-tab", "library");
  $("openCreate").onclick = () => emit("goto-tab", "create");
  // The button over the paper is the real thing. With no plotter connected (demo mode) it
  // plays the drawing through line by line instead.
  $("goBtn").onclick = () => (conn.mode === "demo" ? emit("follow-play") : startDrawing());
  $("saveBtn").onclick = () => emit("save-doc");
  $("shareBtn").onclick = () => shareDrawing();
  $("exportBtn").onclick = () => { if (S.plan) download((S.name || S.doc.name || "drawing") + ".gcode", S.plan.lines.join("\n") + "\n"); };
  $("frameBtn").onclick = () => {
    const b = S.plan && S.plan.box;
    if (!b) return;
    const f = v => v.toFixed(1);
    send(["M5", "G90", `G0 X${f(b.x0)} Y${f(b.y0)}`, `G0 X${f(b.x1)} Y${f(b.y0)}`, `G0 X${f(b.x1)} Y${f(b.y1)}`, `G0 X${f(b.x0)} Y${f(b.y1)}`, `G0 X${f(b.x0)} Y${f(b.y0)}`, `G0 X${homeXY(S.settings).join(" Y")}`]);
    toast("Tracing the outline box with the pen up");
  };
  $("startBtn").onclick = startDrawing;
  on("status", updateButtons);
  on("settings", () => { if (S.doc) replan(); });
}
