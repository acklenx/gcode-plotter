// Turn a doc into a plan: the exact strokes, their order, the G-code, and estimates.
import {bbox, length, joinStrokes, orderStrokes, hatch, moveTime, homeXY} from "./geom.js";
import {outlineColor} from "./doc.js";

const f2 = v => (Math.round(v * 100) / 100).toString();

// Where one layer sits on the paper. Returns map (source point -> mm), its inverse, the
// scale k (mm per source unit) and the box it covers.
//   place.fix = {k, cx, cy}   the user has moved or resized it: fixed scale, centred there
//   doc.absolute              drawn by hand on the paper, already in mm: stays where it is
//   otherwise                 fitted to the drawing area by size, alignment and margin
export function layout(doc, area) {
  const pl = doc.place, all = doc.shapes.flatMap(sh => sh.subs.map(s => s.pts));
  const yDown = doc.unit !== "mm";                    // SVG pixels: y grows downward
  // pl.rot: degrees, anticlockwise as you look at the paper. Quarter turns are exact, so a drawing turned four times is itself again.
  const ang = (((+pl.rot || 0) % 360) + 360) % 360, q = Math.round(ang / 90), quarter = Math.abs(ang - q * 90) < 1e-9;
  const c = quarter ? [1, 0, -1, 0][q % 4] : Math.cos(ang * Math.PI / 180), s = quarter ? [0, 1, 0, -1][q % 4] : Math.sin(ang * Math.PI / 180);
  const orient = ([x, y]) => {
    const y0 = yDown ? -y : y;
    let X = x * c - y0 * s, Y = x * s + y0 * c;
    if (pl.mirX) X = -X;
    if (pl.mirY) Y = -Y;
    return [X, Y];
  };
  const unorient = ([X, Y]) => {
    if (pl.mirY) Y = -Y;
    if (pl.mirX) X = -X;
    const x = X * c + Y * s, y0 = -X * s + Y * c;
    return [x, yDown ? -y0 : y0];
  };
  const b = bbox(all.map(p => p.map(orient)));
  if (!isFinite(b.x0)) return null;
  const w = Math.max(b.w, 1e-9), h = Math.max(b.h, 1e-9);
  let k, ox, oy;
  if (pl.fix) {
    k = pl.fix.k; ox = pl.fix.cx - w * k / 2; oy = pl.fix.cy - h * k / 2;
  } else if (doc.absolute) {
    k = 1; ox = b.x0; oy = b.y0;
  } else {
    const availW = area.w - 2 * pl.margin, availH = area.h - 2 * pl.margin;
    if (availW <= 0 || availH <= 0) return null;
    k = doc.exact ? 1 : Math.min(availW / w, availH / h) * pl.size / 100;   // test patterns keep their true size
    const fx = {l: 0, c: 0.5, r: 1}[pl.align[0]], fy = {b: 0, c: 0.5, t: 1}[pl.align[1]];
    ox = pl.margin + (availW - w * k) * fx; oy = pl.margin + (availH - h * k) * fy;
  }
  const map = p => { const [X, Y] = orient(p); return [ox + (X - b.x0) * k, oy + (Y - b.y0) * k]; };
  const inv = ([x, y]) => unorient([(x - ox) / k + b.x0, (y - oy) / k + b.y0]);
  return {map, inv, k, box: {x0: ox, y0: oy, x1: ox + w * k, y1: oy + h * k, w: w * k, h: h * k}};
}

// The whole drawing: every layer in order, top of the list first. `items` is a list of
// layers (docs, G-code files and pen-change pauses); a single doc is accepted too.
export function buildPlan(items, st) {
  if (!Array.isArray(items)) items = [items];
  const tops = items.filter(Boolean);
  if (!tops.length) return null;
  // Groups are opened out: their layers are drawn in order, and every stroke remembers both
  // the layer it came from and the top-level thing (layer or group) it belongs to.
  const topOf = new Map();
  items = [];
  const walk = (d, t) => { if (d.kind === "group") d.items.forEach(c => walk(c, t)); else { items.push(d); topOf.set(d, t); } };
  tops.forEach(d => walk(d, d.id));
  if (!items.length) return null;
  // the box of a group is the box round everything in it
  const groupBoxes = boxes => {
    const of = d => {
      if (d.kind !== "group") return boxes[d.id] || null;
      const bs = d.items.map(of).filter(Boolean);
      if (!bs.length) return null;
      const b = {x0: Math.min(...bs.map(q => q.x0)), y0: Math.min(...bs.map(q => q.y0)), x1: Math.max(...bs.map(q => q.x1)), y1: Math.max(...bs.map(q => q.y1))};
      b.w = b.x1 - b.x0; b.h = b.y1 - b.y0;
      return (boxes[d.id] = b);
    };
    tops.forEach(of);
  };
  // one G-code file on its own is sent exactly as written
  if (items.length === 1 && items[0].kind === "gcode") {
    const p = planFromGcode(items[0].gcode, st);
    for (const s of p.strokes) { s.item = topOf.get(items[0]); s.leaf = items[0].id; }
    p.boxes = {[items[0].id]: p.box}; p.itemStats = {[items[0].id]: {mm: p.drawMm, strokes: p.strokes.length}}; p.layerStatsOf = {};
    groupBoxes(p.boxes);
    return p;
  }
  const area = {w: st.areaW, h: st.areaH};
  const home = homeXY(st), goHome = `G0 X${f2(home[0])} Y${f2(home[1])}`, toHome = p => Math.hypot(p[0] - home[0], p[1] - home[1]);
  const strokes = [], travel = [], lines = ["M5", "G90"], lineDist = [0, 0, 0];
  const boxes = {}, itemStats = {}, layerStatsOf = {};
  let cur = home, drawn = 0, travelMm = 0, seconds = 0, lifts = 0, any = false, scale = 1, failed = 0;
  const penT = Math.abs(st.penDown - st.penUp) / Math.max(5, st.penRate) * 1.6 + st.penSettleMs / 1000;
  // st.penMode, chosen when a drawing is started: "mono" = one pen for everything, so nothing stops for a pen change;
  // "color" = stop before every new colour, also between layers that have no pen change of their own. Not set: only the stops the drawing asks for.
  const mono = st.penMode === "mono", byColor = st.penMode === "color";
  let lastColor = null, parked = true;
  // A pen change waits where the last line ended, with the pen up. (Until 2026-12-18 the pen went home for every change: a long trip there and back each time.)
  const park = msg => {
    if (mono) return;
    parked = true;
    if (lines[lines.length - 1] !== "M5") { lines.push("M5"); lineDist.push(drawn); }      // after a G-code layer the pen may still be down
    lines.push(msg);
    lineDist.push(drawn);
  };

  for (const doc of items) {
    if (doc.kind === "pause") {
      if (any) park(`M0 ${doc.text || "Change the pen."}`);
      continue;
    }
    if (doc.kind === "gcode") {                        // among other layers: its lines go in as they are
      const p = planFromGcode(doc.gcode, st, cur);
      for (const s of p.strokes) { s.item = topOf.get(doc); s.leaf = doc.id; s.start += drawn; strokes.push(s); }
      travel.push(...p.travel);
      lines.push(...p.lines);
      for (let i = 1; i < p.lineDist.length; i++) lineDist.push(drawn + p.lineDist[i]);
      drawn += p.drawMm; travelMm += p.travelMm; seconds += p.seconds; lifts += p.lifts;
      cur = p.end;
      boxes[doc.id] = p.box; itemStats[doc.id] = {mm: p.drawMm, strokes: p.strokes.length};
      any = any || p.strokes.length > 0;
      continue;
    }
    const lay = layout(doc, area);
    if (!lay) { failed++; continue; }
    boxes[doc.id] = lay.box;
    scale = lay.k;
    const pl = doc.place, layerStats = [];
    const mapped = doc.shapes.map(sh => ({sh, subs: sh.subs.map(s => ({closed: s.closed, pts: s.pts.map(lay.map)}))}));
    let firstLayer = true, itemMm = 0, itemStrokes = 0;
    for (const layer of doc.layers) {
      if (!layer.on) { layerStats.push(null); continue; }
      let polys = [];
      for (const {sh, subs} of mapped) {
        if (outlineColor(sh) === layer.color) for (const s of subs) polys.push(s.pts);
        if (sh.fill === layer.color && layer.fill !== "none") {
          const rings = subs.filter(s => s.closed).map(s => s.pts);
          if (rings.length) {
            const sp = Math.max(0.2, layer.spacing), o = {rule: sh.rule, link: layer.fill === "solid"};
            polys.push(...hatch(rings, sp, layer.hatchAngle, o));
            if (layer.fill === "cross") polys.push(...hatch(rings, sp, layer.hatchAngle + 90, o));
          }
        }
      }
      polys = polys.filter(p => p.length > 1);
      if (!polys.length) { layerStats.push({mm: 0, strokes: 0}); continue; }
      polys = joinStrokes(polys, pl.joinTol);
      const speed = Math.min(st.maxSpeed, Math.max(0.5, layer.speed));
      if (layer.pause && !firstLayer) park(`M0 Fit the ${layer.name} pen.`);
      else if (byColor && any && !parked && lastColor && lastColor !== layer.color) park(`M0 Fit the ${layer.name} pen.`);
      firstLayer = false;
      lastColor = layer.color;
      parked = false;
      let mm = 0, count = 0;
      for (let pass = 0; pass < Math.max(1, layer.passes | 0); pass++) {
        // words are written the way they are read: first letter first, line by line
        const ord = orderStrokes(polys, cur, pl.optimise && doc.toolId !== "text");
        for (const p of ord.polys) {
          const len = length(p);
          const d0 = Math.hypot(p[0][0] - cur[0], p[0][1] - cur[1]);
          if (d0 > 0.02) {
            travel.push([cur[0], cur[1], p[0][0], p[0][1]]);
            travelMm += d0;
            seconds += moveTime(d0, st.maxSpeed, st.startSpeed, st.accel);
            lines.push(`G0 X${f2(p[0][0])} Y${f2(p[0][1])}`);
            lineDist.push(drawn);
          }
          lines.push(`M3 S${f2(layer.angle)}`);
          lineDist.push(drawn);
          strokes.push({color: layer.color, pts: p, len, start: drawn, item: topOf.get(doc), leaf: doc.id});
          for (let i = 1; i < p.length; i++) {
            const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
            drawn += d;
            seconds += moveTime(d, speed, st.startSpeed, st.accel);
            lines.push(`G1 X${f2(p[i][0])} Y${f2(p[i][1])}` + (i === 1 ? ` F${Math.round(speed * 60)}` : ""));
            lineDist.push(drawn);
          }
          lines.push("M5");
          lineDist.push(drawn);
          seconds += 2 * penT;
          lifts++;
          mm += len;
          count++;
          cur = p[p.length - 1];
        }
      }
      layerStats.push({mm, strokes: count});
      itemMm += mm; itemStrokes += count;
    }
    layerStatsOf[doc.id] = layerStats;
    itemStats[doc.id] = {mm: itemMm, strokes: itemStrokes};
    any = any || itemStrokes > 0;
  }
  if (failed && !Object.keys(boxes).length) return null;
  groupBoxes(boxes);
  const back = toHome(cur);
  travel.push([cur[0], cur[1], home[0], home[1]]);
  travelMm += back;
  seconds += moveTime(back, st.maxSpeed, st.startSpeed, st.accel);
  lines.push(goHome);
  lineDist.push(drawn);
  const bs = tops.map(d => boxes[d.id]).filter(Boolean);
  const box = bs.length ? {x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1))} : null;
  if (box) { box.w = box.x1 - box.x0; box.h = box.y1 - box.y0; }
  const only = tops.filter(d => d.kind !== "pause");
  return {strokes, travel, lines, lineDist, jobLines: lines.length, drawMm: drawn, travelMm, seconds, lifts, box, boxes, itemStats, layerStatsOf,
    layerStats: only.length ? layerStatsOf[only[only.length - 1].id] || [] : [], scale};
}

// A G-code file is drawn exactly as written; this only works out the preview.
export function planFromGcode(gcode, st, from) {
  const strokes = [], travel = [], lineDist = [];
  let [x, y] = from || homeXY(st), rel = false, down = false, cur = null, drawn = 0, travelMm = 0, seconds = 0, lifts = 0, feed = st.drawSpeed, unit = 1;
  const word = (l, c) => { const m = new RegExp(c + "\\s*(-?\\d*\\.?\\d+)").exec(l.replace(/^\S+/, "")); return m ? +m[1] : null; };
  const penT = Math.abs(st.penDown - st.penUp) / Math.max(5, st.penRate) * 1.6 + st.penSettleMs / 1000;
  const endStroke = () => { if (cur && cur.pts.length > 1) { cur.len = drawn - cur.start; strokes.push(cur); } cur = null; };
  for (const raw of gcode) {
    const l = raw.toUpperCase();
    const g = /^G0*(\d+)/.exec(l), m = /^M0*(\d+)/.exec(l);
    if (m && (m[1] === "3" || m[1] === "4")) { if (!down) { down = true; lifts++; seconds += penT; cur = {color: "#1f2d3d", pts: [[x, y]], start: drawn}; } }
    else if (m && m[1] === "5") { if (down) seconds += penT; down = false; endStroke(); }
    else if (g && g[1] === "90") rel = false;
    else if (g && g[1] === "91") rel = true;
    else if (g && g[1] === "20") unit = 25.4;
    else if (g && g[1] === "21") unit = 1;
    else if (g && g[1] === "4") seconds += word(l, "S") !== null ? word(l, "S") : (word(l, "P") || 0) / 1000;
    else if (g && g[1] === "92") { const X = word(l, "X"), Y = word(l, "Y"); if (X === null && Y === null) { x = 0; y = 0; } else { if (X !== null) x = X * unit; if (Y !== null) y = Y * unit; } endStroke(); if (down) cur = {color: "#1f2d3d", pts: [[x, y]], start: drawn}; }
    else if (g && +g[1] <= 3) {
      const X = word(l, "X"), Y = word(l, "Y"), F = word(l, "F"), code = +g[1];
      const nx = X === null ? x : (rel ? x + X * unit : X * unit), ny = Y === null ? y : (rel ? y + Y * unit : Y * unit);
      if (F) feed = F * unit / 60;
      let pts = [[nx, ny]];
      if (code >= 2) {                                           // arc: sample it for the preview
        let cx, cy;
        const R = word(l, "R");
        if (R !== null) {
          const r = R * unit, dx = nx - x, dy = ny - y, d = Math.hypot(dx, dy), hh = Math.sqrt(Math.max(0, r * r - d * d / 4));
          const sg = ((code === 2) !== (r < 0)) ? -1 : 1;
          cx = x + dx / 2 - sg * hh * dy / (d || 1); cy = y + dy / 2 + sg * hh * dx / (d || 1);
        } else { cx = x + (word(l, "I") || 0) * unit; cy = y + (word(l, "J") || 0) * unit; }
        const r = Math.hypot(x - cx, y - cy), a0 = Math.atan2(y - cy, x - cx), a1 = Math.atan2(ny - cy, nx - cx);
        let sw = code === 2 ? a0 - a1 : a1 - a0;
        if (sw <= 1e-6) sw += 2 * Math.PI;
        if (code === 2) sw = -sw;
        const n = Math.max(4, Math.ceil(Math.abs(sw) * r / 0.5));
        pts = [];
        for (let i = 1; i < n; i++) pts.push([cx + r * Math.cos(a0 + sw * i / n), cy + r * Math.sin(a0 + sw * i / n)]);
        pts.push([nx, ny]);
      }
      const v = code === 0 ? st.maxSpeed : Math.min(st.maxSpeed, feed);
      let px = x, py = y, d = 0;
      for (const p of pts) { d += Math.hypot(p[0] - px, p[1] - py); px = p[0]; py = p[1]; }
      seconds += moveTime(d, v, st.startSpeed, st.accel);
      if (down && cur) { cur.pts.push(...pts); drawn += d; } else { travel.push([x, y, nx, ny]); travelMm += d; }
      x = nx; y = ny;
    }
    lineDist.push(drawn);
  }
  endStroke();
  lineDist.unshift(0);
  const b = bbox(strokes.map(s => s.pts));
  return {strokes, travel, lines: gcode, lineDist, jobLines: gcode.length, drawMm: drawn, travelMm, seconds, lifts,
    box: isFinite(b.x0) ? b : null, layerStats: [], scale: 1, end: [x, y]};
}

// Where the pen is after each line and how long each line takes: enough to animate a job between
// the plotter's reports. Arcs are timed along their chord, which is close enough to follow along.
export function timeline(lines, st, from) {
  let [x, y] = from || homeXY(st), rel = false, down = false, feed = st.drawSpeed, unit = 1;
  const word = (l, c) => { const m = new RegExp(c + "\\s*(-?\\d*\\.?\\d+)").exec(l.replace(/^\S+/, "")); return m ? +m[1] : null; };
  const penT = Math.abs(st.penDown - st.penUp) / Math.max(5, st.penRate) * 1.6 + st.penSettleMs / 1000;
  const start = [], end = [], sec = [], pen = [];
  for (const raw of lines) {
    const l = String(raw).toUpperCase(), g = /^G0*(\d+)/.exec(l), m = /^M0*(\d+)/.exec(l);
    let t = 0;
    start.push([x, y]);
    if (m && (m[1] === "3" || m[1] === "4")) { if (!down) t = penT; down = true; }
    else if (m && m[1] === "5") { if (down) t = penT; down = false; }
    else if (g && g[1] === "90") rel = false;
    else if (g && g[1] === "91") rel = true;
    else if (g && g[1] === "20") unit = 25.4;
    else if (g && g[1] === "21") unit = 1;
    else if (g && g[1] === "4") t = word(l, "S") !== null ? word(l, "S") : (word(l, "P") || 0) / 1000;
    else if (g && g[1] === "92") { const X = word(l, "X"), Y = word(l, "Y"); if (X === null && Y === null) { x = 0; y = 0; } else { if (X !== null) x = X * unit; if (Y !== null) y = Y * unit; } }
    else if (g && +g[1] <= 3) {
      const X = word(l, "X"), Y = word(l, "Y"), F = word(l, "F");
      const nx = X === null ? x : (rel ? x + X * unit : X * unit), ny = Y === null ? y : (rel ? y + Y * unit : Y * unit);
      if (F) feed = F * unit / 60;
      t = moveTime(Math.hypot(nx - x, ny - y), +g[1] === 0 ? st.maxSpeed : Math.min(st.maxSpeed, feed), st.startSpeed, st.accel);
      x = nx; y = ny;
    }
    end.push([x, y]); sec.push(t); pen.push(down);
  }
  return {start, end, sec, pen};
}
