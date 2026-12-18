// Create screen: make a drawing from nothing: patterns, lettering, a sketch pad,
// photo tracing and calibration test patterns.
import {$, h, on, emit, toast, prefs, debounce, clamp} from "./util.js";
import {S} from "./app.js";
import {makeDoc, colorName} from "./doc.js";
import {addItem, replaceItem, removeItem, itemById, selectItem, clearAll, makeBlank, isBlank, addBlankLayer} from "./draw.js";
import {layout} from "./plan.js";
import {link} from "./link.js";
import {thumbnail} from "./paper.js";
import {GENERATORS, CALIBRATIONS, PALETTE, rng} from "./generators.js";
import {renderText, FONTS, fontInfo, fontReady, loadFont} from "./text.js";
import {loadGray, squiggle, crosshatch, outline} from "./trace.js";
import {simplify, bbox} from "./geom.js";

const TEXT_TOOL = {id: "text", name: "Text Only", kind: "text"};
const LIBRARY_TOOL = {id: "library", name: "Library", kind: "link"};
const PLACEHOLDER = "Your Text Here";      // shown on the paper until something is typed
const NEW_TOOL = {id: "new", name: "New", kind: "new"};
const TEXT_DEFAULTS = {text: "", font: "futural", align: "center", lineGap: 1.3, spacing: 0, pen: PALETTE[0], fill: "none", fillPen: "same", fillGap: 1};
const SKETCH_TOOL = {id: "sketch", name: "Sketch", kind: "sketch"};
const PHOTO_TOOL = {id: "photo", name: "Photo", kind: "photo"};
const TOOLS = [NEW_TOOL, LIBRARY_TOOL, TEXT_TOOL, SKETCH_TOOL, PHOTO_TOOL, ...GENERATORS.map(g => ({...g, kind: "gen"})), ...CALIBRATIONS.map(c => ({...c, kind: "cal"}))];
const state = prefs.get("create", {});
let tool = null, values = {}, strokes = [], sketchColor = PALETTE[0], photo = null, started = false;
// Every tool adds a layer to the drawing. curId is the layer this panel is editing: the
// selected one if this tool made it, otherwise none, and the next thing made is a new layer.
let curId = null, own = false;
const curItem = () => (curId && itemById(curId)) || null;
const clone = o => JSON.parse(JSON.stringify(o));
const mine = fn => { own = true; try { return fn(); } finally { own = false; } };

const toSubs = shapes => shapes.flatMap(sh => sh.subs.map(s => ({color: sh.stroke || sh.fill, pts: s.pts})));
const flipY = shapes => shapes.map(sh => ({...sh, subs: sh.subs.map(s => ({...s, pts: s.pts.map(p => [p[0], -p[1]])}))}));

function defaults(t) {
  const v = {};
  for (const p of t.params || []) v[p.key] = p.def;
  return Object.assign(v, state[t.id] || {});
}

function build() {
  const t = tool, st = S.settings;
  if (t.kind === "gen") return {shapes: t.make(values, rng), opts: {unit: "mm"}};
  if (t.kind === "cal") { const r = t.make(st); return {shapes: r.shapes, hints: r.hints, opts: {unit: "mm", exact: true}}; }
  if (t.kind === "text") {
    if (!fontReady(values.font)) {
      // the style is fetched the first time it is picked; draw again when it arrives
      loadFont(values.font).then(ok => { if (!ok) toast("Could not load that lettering style", "err"); else if (tool === t) { refresh(); markFonts(); } });
      return {pending: true, shapes: [], opts: {}};
    }
    const outlined = fontInfo(values.font).kind === "outline", filled = outlined && values.fill !== "none";
    const fillCol = filled ? (values.fillPen === "same" ? values.pen : values.fillPen) : null;
    const shapes = renderText(values.text || PLACEHOLDER, values.font, {lineGap: values.lineGap, align: values.align, spacing: values.spacing, color: values.pen, fill: fillCol});
    const hints = outlined ? {[values.pen]: {fill: "none"}} : null;
    if (filled) hints[fillCol] = {fill: values.fill, spacing: values.fillGap, hatchAngle: 45};
    return {shapes, hints, keep: true, opts: {unit: "px"}};
  }
  if (t.kind === "sketch") {
    return {shapes: strokes.map(s => ({stroke: s.color, fill: null, subs: [{pts: simplify(s.pts, 0.15), closed: false}]})).filter(s => s.subs[0].pts.length > 1), opts: {unit: "mm", absolute: true}};
  }
  if (t.kind === "photo") {
    if (!photo) return {shapes: [], opts: {unit: "px"}};
    const o = {rows: values.rows, invert: values.invert === "yes", gamma: values.gamma, color: PALETTE[0]};
    const shapes = values.mode === "outline" ? outline(photo, {...o, threshold: values.threshold / 100})
      : values.mode === "hatch" ? crosshatch(photo, {...o, levels: values.levels})
      : squiggle(photo, {...o, strength: values.strength});
    return {shapes, opts: {unit: "px"}};
  }
  return {shapes: [], opts: {}};
}

// touch: the user changed something. A layer nobody has touched is only a preview of the
// tool: picking another tool replaces it, so browsing the patterns does not pile up layers.
function refresh(touch = true) {
  if (!tool || tool.kind === "link") return;
  const r = build();
  if (r.pending) return;
  if (tool.kind !== "sketch") { state[tool.id] = values; prefs.set("create", state); }
  let cur = curItem();
  if (cur && cur.toolId !== tool.id) { cur = null; curId = null; }
  if (!r.shapes.length) {
    if (cur && tool.kind === "sketch") { if (!isBlank(cur)) mine(() => replaceItem(cur.id, makeBlank())); }      // a sketch with nothing on it stays, as a blank layer
    else if (cur) { const id = cur.id; curId = null; mine(() => removeItem(id)); }
    return;
  }
  const doc = makeDoc(tool.kind === "text" ? (values.text || "Text").split("\n")[0].slice(0, 20) : tool.name, "shapes", r.shapes, r.opts);
  if (r.opts.exact) doc.place.align = "lb";
  doc.toolId = tool.id;
  doc.values = clone(tool.kind === "sketch" ? {strokes} : values);
  doc.draft = cur ? !!cur.draft && !touch : !touch;
  if (cur) {
    // keep where the layer sits, and its pens, while it is being changed
    const old = cur.place.fix ? layout(cur, {w: S.settings.areaW, h: S.settings.areaH}) : null;
    doc.place = cur.place;
    for (const l of doc.layers) { const o = cur.layers.find(x => x.color === l.color); if (o && (!r.hints || r.keep)) Object.assign(l, o); }
    if (tool.kind === "sketch" && old) {            // a sketch that was moved: the strokes already drawn stay put
      const b = bbox(doc.shapes.flatMap(sh => sh.subs.map(x => x.pts)));
      const c = old.map([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
      doc.place.fix.cx = c[0]; doc.place.fix.cy = c[1];
    }
  }
  if (r.hints) for (const l of doc.layers) Object.assign(l, r.hints[l.color] || {});
  if (cur) mine(() => replaceItem(cur.id, doc));
  else { mine(() => addItem(doc)); curId = doc.id; }
}
const refreshSoon = debounce(() => refresh(), 90);
const refreshSlow = debounce(() => refresh(), 260);

function slider(p) {
  const out = h("output", {class: "mono", text: String(values[p.key])});
  const input = h("input", {type: "range", min: p.min, max: p.max, step: p.step, value: values[p.key]});
  input.addEventListener("input", () => { values[p.key] = +input.value; out.textContent = input.value; (tool.kind === "photo" ? refreshSlow : refreshSoon)(); });
  return h("label", {class: "slider"}, p.label + " ", out, input);
}
function select(key, label, options, changed) {
  const sel = h("select", {"data-f": key}, ...options.map(([v, t]) => h("option", {value: v, selected: values[key] === v}, t)));
  sel.addEventListener("change", () => { values[key] = sel.value; if (changed) changed(sel.value); if (tool.kind === "photo" || tool.kind === "text") { renderForm(); refocus(key); } refreshSoon(); });
  return h("label", {class: "num"}, label, sel);
}

// ---------- lettering: style picker and pens ----------
function fontTile(f) {
  const W = 132, H = 46, dpr = 2, cv = h("canvas", {width: W * dpr, height: H * dpr, "aria-hidden": "true"});
  const c = cv.getContext("2d");
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of f.prev) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  const k = Math.min((W - 16) / (x1 - x0), (H - 12) / (y1 - y0)) * dpr, ox = (W * dpr - (x1 - x0) * k) / 2, oy = (H * dpr - (y1 - y0) * k) / 2;
  c.beginPath();
  for (const p of f.prev) {
    for (let i = 0; i < p.length; i += 2) c[i ? "lineTo" : "moveTo"](ox + (p[i] - x0) * k, oy + (p[i + 1] - y0) * k);
    if (f.kind === "outline") c.closePath();
  }
  c.fillStyle = c.strokeStyle = PALETTE[0];
  c.lineWidth = 1.4 * dpr; c.lineJoin = c.lineCap = "round";
  if (f.kind === "outline") c.fill("nonzero"); else c.stroke();
  return h("button", {type: "button", class: "font", role: "radio", "aria-checked": values.font === f.id ? "true" : "false", "data-id": f.id,
    "data-f": "font:" + f.id, onclick: () => { values.font = f.id; renderForm(); refocus("font:" + f.id); refresh(); }}, cv, h("span", {text: f.name}));
}
function fontPicker() {
  const group = (kind, title, note) => h("div", {class: "fontgroup"},
    h("p", {class: "fonthead"}, h("b", {text: title}), " " + note),
    h("div", {class: "fontgrid", role: "radiogroup", "aria-label": title + " lettering styles"}, ...FONTS.filter(f => f.kind === kind).map(fontTile)));
  return h("div", {class: "fontpick", id: "fontPick"},
    group("line", "Single line", "one pen stroke per letter: quick to draw"),
    group("outline", "Outline", "drawn as a shape: can be filled in"));
}
// the form is rebuilt after a choice: put the keyboard focus back where it was
function refocus(f) { const el = document.querySelector(`#toolForm [data-f="${f}"]`); if (el) el.focus({preventScroll: true}); }
// show which style is still on its way, and keep the chosen one in view inside its list
function markFonts() {
  const sel = document.querySelector('#fontPick .font[aria-checked="true"]');
  if (sel) { const g = sel.parentElement; g.scrollTop = sel.offsetTop - g.offsetTop - (g.clientHeight - sel.offsetHeight) / 2; }
  for (const b of document.querySelectorAll("#fontPick .font")) b.classList.toggle("busy", b.dataset.id === values.font && !fontReady(values.font));
}
function penPicker(key, label, withSame) {
  const opts = (withSame ? ["same"] : []).concat(PALETTE.slice(0, 6));
  return h("div", {class: "penrow"}, h("span", {class: "penlabel", text: label}),
    h("div", {class: "swatches", role: "radiogroup", "aria-label": label}, ...opts.map(c => h("button", {type: "button", role: "radio",
      class: c === "same" ? "same" : "", "aria-checked": values[key] === c ? "true" : "false", "aria-label": c === "same" ? "Same pen as the outline" : colorName(c),
      title: c === "same" ? "Same pen as the outline" : colorName(c), style: c === "same" ? {} : {background: c},
      "data-f": key + ":" + c, onclick: () => { values[key] = c; renderForm(); refocus(key + ":" + c); refresh(); }}, c === "same" ? "=" : null))));
}

function renderForm() {
  const form = $("toolForm"), t = tool;
  $("toolTitle").textContent = t.name;
  $("sketchWrap").hidden = t.kind !== "sketch";
  $("photoWrap").hidden = t.kind !== "photo";
  $("toolRandom").hidden = t.kind !== "gen";
  $("toolNote").textContent = t.note || (t.kind === "sketch" ? "Draw straight on the paper with a finger, a pen or the mouse. Click a layer's picture beside the paper to let go of it and start a new layer." : t.kind === "text" ? "Type your message and pick a style: it appears on the paper as its own layer as you go. Drag it on the paper to move it, or drag a corner to resize it. Outline styles can be filled; a fill in a second pen pauses so you can swap pens." : t.kind === "photo" ? "Works best with clear, high-contrast pictures. Outline suits logos and clip-art; squiggle and hatch suit photos." : "");
  const kids = [];
  if (t.kind === "gen") kids.push(...t.params.map(slider));
  if (t.kind === "text") {
    const ta = h("textarea", {rows: 3, "aria-label": "Text to draw", maxlength: 300, placeholder: PLACEHOLDER});
    ta.value = values.text;
    ta.addEventListener("input", () => { values.text = ta.value; refreshSoon(); });
    const outlined = fontInfo(values.font).kind === "outline", filled = outlined && values.fill !== "none";
    kids.push(ta, fontPicker(),
      h("div", {class: "formgrid"},
        select("align", "Line up", [["left", "Left"], ["center", "Centre"], ["right", "Right"]]),
        outlined ? select("fill", "Inside the letters", [["none", "Empty (outline only)"], ["hatch", "Hatched"], ["cross", "Cross-hatched"], ["solid", "Solid colour"]], v => { values.fillGap = v === "solid" ? 0.4 : 1; }) : null),
      penPicker("pen", outlined ? "Outline pen" : "Pen", false),
      filled ? penPicker("fillPen", "Fill pen", true) : null,
      filled ? slider({key: "fillGap", label: values.fill === "solid" ? "Pen tip width mm" : "Gap between fill lines mm", min: 0.2, max: 3, step: 0.1}) : null,
      slider({key: "lineGap", label: "Line spacing", min: 0.8, max: 2.5, step: 0.1}), slider({key: "spacing", label: "Letter spacing", min: -2, max: 12, step: 1}));
  }
  if (t.kind === "photo") {
    kids.push(h("div", {class: "formgrid"}, select("mode", "Style", [["squiggle", "Squiggle lines"], ["hatch", "Cross-hatch"], ["outline", "Outline"]]), select("invert", "Draw the", [["no", "dark parts"], ["yes", "light parts"]])));
    if (values.mode !== "outline") kids.push(slider({key: "rows", label: "Detail (rows)", min: 10, max: 90, step: 1}));
    if (values.mode === "squiggle") kids.push(slider({key: "strength", label: "Wave height", min: 0.3, max: 2, step: 0.1}));
    if (values.mode === "hatch") kids.push(slider({key: "levels", label: "Shades", min: 1, max: 4, step: 1}));
    if (values.mode === "outline") kids.push(slider({key: "threshold", label: "Darkness cut-off %", min: 10, max: 90, step: 1}));
    kids.push(slider({key: "gamma", label: "Contrast", min: 0.4, max: 2.5, step: 0.1}));
  }
  form.replaceChildren(...kids.filter(Boolean));
  if (t.kind === "text") markFonts();
}

function freshValues(t) {
  let v = defaults(t);
  if (t.kind === "text") { v = Object.assign({}, TEXT_DEFAULTS, state.text || {}, {text: TEXT_DEFAULTS.text}); if (fontInfo(v.font).id !== v.font) v.font = TEXT_DEFAULTS.font; }
  if (t.kind === "photo") v = Object.assign({mode: "squiggle", invert: "no", rows: 40, strength: 1, levels: 3, threshold: 50, gamma: 1}, state.photo || {});
  return v;
}
// Point the panel at a tool, and at the layer it should edit (or none).
function bind(t, item) {
  tool = t;
  curId = item ? item.id : null;
  values = item ? clone(item.values) : freshValues(t);
  strokes = t.kind === "sketch" ? (item && item.values.strokes ? clone(item.values.strokes) : []) : strokes;
  if (t.kind === "sketch") values = {};
  for (const b of $("toolGrid").children) b.setAttribute("aria-checked", b.dataset.id === t.id ? "true" : "false");
  renderForm();
  sketchMode();
}
const editable = d => !!d && !!d.toolId && !!d.values && d.toolId !== "photo" && TOOLS.some(t => t.id === d.toolId);
// Put the cursor in the text box, with what is there selected, so typing replaces it (and a phone shows its keyboard).
function focusText() { const ta = document.querySelector("#toolForm textarea"); if (ta) { ta.focus(); ta.select(); } }
function pick(t) {
  if (t.kind === "link") { emit("goto-tab", "library"); return; }
  if (t.kind === "new") {                 // a clean sheet: every layer goes, and one blank layer takes their place
    const had = S.items.some(d => !isBlank(d));
    curId = null;
    mine(() => clearAll());
    bind(SKETCH_TOOL, itemById(S.sel));
    toast(had ? "New drawing. Undo brings the old one back." : "New drawing");
    return;
  }
  const prev = curItem(), sel = S.sel && itemById(S.sel);
  if (editable(sel) && sel.toolId === t.id) { bind(t, sel); if (t.kind === "text") focusText(); return; }    // carry on with the layer this tool made
  if (prev && prev.draft) { curId = null; mine(() => removeItem(prev.id)); }       // it was only being looked at
  bind(t, null);
  refresh(false);
  if (t.kind === "text") focusText();
}

// ---------- sketch: drawn straight onto the paper, in millimetres ----------
let tabNow = "", liveStroke = null;
// The paper takes pen input only while the Sketch tool is showing.
function sketchMode() {
  const onNow = tabNow === "create" && !!tool && tool.kind === "sketch" && !!S.paper;
  if (!S.paper) return;
  $("paperWrap").classList.toggle("sketchmode", onNow);
  S.paper.sketchOwner = () => curId;
  S.paper.set({live: null, sketch: !onNow ? null : {
    down: (x, y) => { liveStroke = {color: sketchColor, pts: [[x, y]]}; S.paper.set({live: liveStroke}); },
    move: (x, y) => {
      if (!liveStroke) return;
      const l = liveStroke.pts[liveStroke.pts.length - 1];
      if (Math.hypot(x - l[0], y - l[1]) > 0.25) { liveStroke.pts.push([x, y]); S.paper.invalidate(); }
    },
    up: () => {
      if (liveStroke && liveStroke.pts.length > 1) {
        // a sketch layer that has been moved or resized: put the new stroke into its own coordinates
        const cur = curItem(), lay = cur && cur.toolId === "sketch" && cur.place.fix ? layout(cur, {w: S.settings.areaW, h: S.settings.areaH}) : null;
        strokes.push(lay ? {color: liveStroke.color, pts: liveStroke.pts.map(lay.inv)} : liveStroke);
      }
      liveStroke = null;
      S.paper.set({live: null});
      refresh();
    }}});
}
function initSketch() {
  $("sketchUndo").onclick = () => { strokes.pop(); refresh(); };
  $("sketchClear").onclick = () => { strokes = []; refresh(); };
  $("sketchColors").replaceChildren(...PALETTE.slice(0, 6).map((c, i) => h("button", {type: "button", role: "radio", "aria-checked": i === 0 ? "true" : "false",
    "aria-label": "Colour " + (i + 1), style: {background: c}, onclick: e => {
      sketchColor = c;
      for (const b of $("sketchColors").children) b.setAttribute("aria-checked", b === e.currentTarget ? "true" : "false");
    }})));
}

async function loadPhoto(file) {
  try {
    photo = await loadGray(file, 200);
    if (tool !== PHOTO_TOOL_REF() || !curItem()) pick(PHOTO_TOOL_REF());
    refresh();
    toast("Picture loaded");
  } catch (e) { toast("Could not read that picture", "err"); }
}
const PHOTO_TOOL_REF = () => PHOTO_TOOL;

// small pictures for the tool buttons
function toolThumb(t) {
  const cv = h("canvas", {width: 112, height: 112, "aria-hidden": "true"});
  let shapes = [];
  try {
    if (t.kind === "gen") { const v = {}; for (const p of t.params) v[p.key] = p.def; v.colors = Math.min(2, v.colors || 1); shapes = t.make(v, rng); }
    else if (t.kind === "cal") shapes = t.make(S.settings).shapes;
    else if (t.kind === "text") shapes = flipY(renderText("Abc", "futural"));
    else if (t.kind === "new") shapes = [{stroke: PALETTE[0], subs: [{pts: [[0, 0], [30, 0], [40, -10], [40, -52], [0, -52], [0, 0]]}, {pts: [[30, 0], [30, -10], [40, -10]]}]}, {stroke: PALETTE[2], subs: [{pts: [[20, -20], [20, -40]]}, {pts: [[10, -30], [30, -30]]}]}];
    else if (t.kind === "link") shapes = [[0, 0, 26, 20], [32, 0, 26, 20], [0, -26, 26, 20], [32, -26, 26, 20]].map(([x, y, w, hh], i) => ({stroke: PALETTE[i % 4], subs: [{pts: [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh], [x, y]]}]}));
    else if (t.kind === "sketch") shapes = [{stroke: PALETTE[1], subs: [{pts: Array.from({length: 40}, (_, i) => [i, 12 * Math.sin(i / 4) + i * 0.4])}]}, {stroke: PALETTE[2], subs: [{pts: Array.from({length: 30}, (_, i) => [8 + 12 * Math.cos(i / 4.6), -22 + 10 * Math.sin(i / 4.6)])}]}];
    else if (t.kind === "photo") shapes = Array.from({length: 7}, (_, r) => ({stroke: PALETTE[0], subs: [{pts: Array.from({length: 60}, (_, i) => [i, r * 8 + Math.sin(i * (0.3 + 0.5 * Math.exp(-(((i - 30) / 12) ** 2 + ((r - 3) / 2) ** 2)))) * 3 * Math.exp(-(((i - 30) / 14) ** 2 + ((r - 3) / 2.4) ** 2))])}]}));
  } catch (e) { /* leave blank */ }
  thumbnail(cv, toSubs(shapes), 112, 0.1);
  return cv;
}

export function initCreate() {
  initSketch();
  $("toolRandom").onclick = () => {
    for (const p of tool.params || []) {
      const steps = Math.round((p.max - p.min) / p.step);
      values[p.key] = +(p.min + Math.round(Math.random() * steps) * p.step).toFixed(3);
    }
    renderForm();
    refresh();
  };
  // "New layer": keep the same tool, but what is made next goes on a layer of its own
  $("toolNew").onclick = () => {
    const prev = curItem();
    if (prev) prev.draft = false;
    if (tool.kind === "sketch" || tool.kind === "photo") { mine(() => addBlankLayer()); bind(tool.kind === "sketch" ? tool : SKETCH_TOOL, itemById(S.sel)); }
    else { bind(tool, null); if (tool.kind === "text") { values.text = ""; renderForm(); } refresh(false); }
    toast(tool.kind === "sketch" ? "New layer: draw on the paper to start it" : tool.kind === "text" ? "New layer: type to start it" : "New layer");
    if (tool.kind === "text") focusText();
  };
  const syncNew = () => { $("toolNew").disabled = !curItem(); };
  on("doc-changed", syncNew);
  on("sel", syncNew);
  $("toolUse").onclick = () => {
    const cur = curItem();
    if (cur) cur.draft = false;
    emit("goto-tab", "draw");
  };
  // Selecting a layer brings up the tool that made it, so it can be changed. Letting go of the
  // selection means the next thing made is a new layer.
  on("sel", () => {
    if (own || !started || !tool) return;
    const sel = S.sel && itemById(S.sel);
    if (sel && sel.id === curId) return;
    if (editable(sel)) bind(TOOLS.find(t => t.id === sel.toolId), sel);
    else { const prev = curItem(); if (prev) prev.draft = false; bind(tool, null); if (tool.kind === "text") { values.text = ""; renderForm(); } }
  });
  // after an undo or redo the layer may not be what this panel last saw: read it again
  on("restored", () => {
    if (!started || !tool) return;
    const sel = S.sel && itemById(S.sel);
    if (editable(sel)) bind(TOOLS.find(t => t.id === sel.toolId), sel);
    else { bind(tool, null); if (tool.kind === "text") { values.text = ""; renderForm(); } }
  });
  const pd = $("photoDrop"), pf = $("photoFile");
  pd.onclick = () => pf.click();
  pf.onchange = () => { if (pf.files[0]) loadPhoto(pf.files[0]); pf.value = ""; };
  on("photo", f => { emit("goto-tab", "create"); loadPhoto(f); });
  // build the tool buttons the first time the screen is shown (thumbnails take a moment)
  on("tab", name => {
    tabNow = name;
    if (name !== "create") return;
    if (!started) {
      started = true;
      $("toolGrid").replaceChildren(...TOOLS.map(t => h("button", {type: "button", class: "tool", role: "radio", "aria-checked": "false", "data-id": t.id, onclick: () => pick(t)}, toolThumb(t), h("span", {text: t.name}))));
      const sel = S.sel && itemById(S.sel);
      const asked = TOOLS.find(t => t.id === link.tool && t.kind !== "link");                                  // a link that was followed names its tool
      if (asked) { link.tool = null; pick(asked); }
      else if (editable(sel)) bind(TOOLS.find(t => t.id === sel.toolId), sel); else bind(SKETCH_TOOL, null);      // Draw opens on Sketch
    }
  });
  on("tab", name => { tabNow = name; sketchMode(); });
}
