// A drawing ("doc"): shapes, one layer per colour, and how it sits on the paper.
import {S} from "./app.js";

const NAMED = [["Black", 0, 0, 0], ["Grey", 128, 128, 128], ["White", 255, 255, 255], ["Red", 220, 40, 40], ["Orange", 240, 140, 30],
  ["Yellow", 240, 215, 40], ["Green", 50, 160, 70], ["Teal", 30, 160, 160], ["Blue", 40, 90, 210], ["Purple", 130, 70, 190],
  ["Pink", 235, 110, 170], ["Brown", 130, 85, 50]];

export function colorName(hex) {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  let best = "Colour", bd = Infinity;
  for (const [n, R, G, B] of NAMED) {
    const d = 2 * (r - R) ** 2 + 4 * (g - G) ** 2 + 3 * (b - B) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

export const defaultPlace = () => ({size: 100, rot: 0, mirX: false, mirY: false, align: "cc", margin: 3, joinTol: 0.3, optimise: true});

// The colour a shape's outline is drawn in: its stroke, or its fill if it has no stroke.
export const outlineColor = sh => sh.stroke || sh.fill;

export function makeDoc(name, kind, shapes, extra = {}) {
  const doc = {name, kind, shapes, layers: [], place: defaultPlace(), skipped: 0, ...extra};
  rebuildLayers(doc);
  return doc;
}

// One layer per colour that appears, keeping any settings the user already made.
export function rebuildLayers(doc) {
  const old = new Map(doc.layers.map(l => [l.color, l]));
  const seen = new Map();
  for (const sh of doc.shapes) {
    const oc = outlineColor(sh);
    if (oc) { const e = seen.get(oc) || {lines: 0, fills: 0}; e.lines++; seen.set(oc, e); }
    if (sh.fill && sh.subs.some(s => s.closed)) { const e = seen.get(sh.fill) || {lines: 0, fills: 0}; e.fills++; seen.set(sh.fill, e); }
  }
  const st = S.settings;
  const names = {};
  doc.layers = [...seen.keys()].map((color, i) => {
    const prev = old.get(color);
    if (prev) return prev;
    let nm = colorName(color);
    names[nm] = (names[nm] || 0) + 1;
    if (names[nm] > 1) nm += " " + names[nm];
    const info = seen.get(color);
    return {color, name: nm, on: true, speed: st.drawSpeed, angle: st.penDown, passes: 1,
      // a colour that is only ever a fill gets hatched by default, otherwise nothing would be drawn for it
      fill: info.lines === 0 ? "hatch" : "none", spacing: 1, hatchAngle: 45, pause: i > 0};
  });
  return doc;
}

// Compact form for saving: round coordinates, drop what can be rebuilt.
// ---- groups: several layers (or groups) treated as one ----
export const isGroup = d => !!d && d.kind === "group";
// every real layer inside, in drawing order (a plain layer is its own only leaf)
export const leavesOf = d => (isGroup(d) ? d.items.flatMap(leavesOf) : [d]);
export const leafCount = d => leavesOf(d).filter(x => x.kind !== "pause").length;
export function makeGroup(items) {
  const first = items.flatMap(leavesOf).find(x => x.kind !== "pause");
  return {kind: "group", name: first ? first.name : "Group", items, shapes: [], layers: [], place: defaultPlace()};
}

export function serialise(doc) {
  if (isGroup(doc)) return {v: 1, kind: "group", name: doc.name, items: doc.items.map(serialise), ...(doc.hidden ? {hid: 1} : {})};
  const r = v => Math.round(v * 100) / 100;
  return {
    v: 1, name: doc.name, kind: doc.kind, skipped: doc.skipped || 0, place: doc.place, layers: doc.layers, unit: doc.unit || "px", exact: !!doc.exact, abs: doc.absolute ? 1 : 0, tool: doc.toolId || null, values: doc.values || null, text: doc.text || null,
    shapes: doc.shapes.map(sh => ({s: sh.stroke, f: sh.fill, w: sh.rule === "nonzero" ? 1 : 0, p: sh.subs.map(sub => ({c: sub.closed ? 1 : 0, d: sub.pts.flatMap(p => [r(p[0]), r(p[1])])}))})),
    gcode: doc.gcode || null, ...(doc.hidden ? {hid: 1} : {}),      // hid: a hidden layer is kept, but is not on the paper and is not drawn
  };
}

export function deserialise(o) {
  if (o && o.kind === "group") return {kind: "group", name: o.name || "Group", items: (o.items || []).map(deserialise), shapes: [], layers: [], place: defaultPlace(), ...(o.hid ? {hidden: true} : {})};
  const shapes = (o.shapes || []).map(sh => ({stroke: sh.s, fill: sh.f, ...(sh.w ? {rule: "nonzero"} : {}), subs: sh.p.map(sub => {
    const pts = [];
    for (let i = 0; i < sub.d.length; i += 2) pts.push([sub.d[i], sub.d[i + 1]]);
    return {closed: !!sub.c, pts};
  })}));
  const doc = {name: o.name, kind: o.kind, shapes, layers: o.layers || [], place: Object.assign(defaultPlace(), o.place), skipped: o.skipped || 0, unit: o.unit || "px", exact: !!o.exact, absolute: !!o.abs, gcode: o.gcode || null, toolId: o.tool || null, values: o.values || null, text: o.text || null};
  if (doc.kind !== "gcode" && doc.kind !== "pause") rebuildLayers(doc);
  if (o.hid) doc.hidden = true;
  return doc;
}

// A pen-change pause that sits in the stack of layers like any other.
export const makePause = (text = "Change the pen.") => ({name: "Pen change", kind: "pause", text, shapes: [], layers: [], place: defaultPlace()});

// A whole drawing (every layer) for saving, and back. Older saves hold a single layer.
export const serialiseAll = (items, name) => ({v: 2, name, items: items.map(serialise)});
export const deserialiseAll = o => (o && o.v === 2 ? o.items.map(deserialise) : [deserialise(o)]);

// Give every stroke of a layer one colour, keeping the pen settings of its first colour.
export function recolor(doc, color) {
  const keep = doc.layers[0];
  for (const sh of doc.shapes) { if (sh.fill) sh.fill = color; if (sh.stroke || !sh.fill) sh.stroke = color; }
  doc.layers = [];
  rebuildLayers(doc);
  if (keep && doc.layers[0]) Object.assign(doc.layers[0], {speed: keep.speed, angle: keep.angle, passes: keep.passes, fill: keep.fill, spacing: keep.spacing, hatchAngle: keep.hatchAngle, pause: false});
  return doc;
}
