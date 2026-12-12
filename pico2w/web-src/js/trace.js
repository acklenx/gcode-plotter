// Pictures -> pen strokes, all in the browser. Nothing is uploaded anywhere.
import {simplify} from "./geom.js";

// Greyscale copy of an image, at most `max` pixels on the long side. 0 = black, 1 = white.
export async function loadGray(file, max = 200) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(2, Math.round(bmp.width * k)), h = Math.max(2, Math.round(bmp.height * k));
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const c = cv.getContext("2d", {willReadFrequently: true});
  c.fillStyle = "#fff"; c.fillRect(0, 0, w, h);
  c.drawImage(bmp, 0, 0, w, h);
  const d = c.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
  // stretch the contrast so pale photos still give a full range
  let lo = 1, hi = 0;
  for (const v of g) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo > 0.05) for (let i = 0; i < g.length; i++) g[i] = (g[i] - lo) / (hi - lo);
  return {g, w, h};
}

function sampler(img, invert, gamma) {
  const {g, w, h} = img;
  return (x, y) => {
    x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, i = yi * w + xi;
    const v = g[i] * (1 - fx) * (1 - fy) + g[i + 1] * fx * (1 - fy) + g[i + w] * (1 - fx) * fy + g[i + w + 1] * fx * fy;
    const dark = invert ? v : 1 - v;
    return Math.pow(dark, gamma);
  };
}

// Wavy rows: the darker the picture, the taller and tighter the wave.
export function squiggle(img, {rows = 40, strength = 1, invert = false, gamma = 1, color = "#1f2d3d"}) {
  const dark = sampler(img, invert, gamma), {w, h} = img, gap = h / rows, shapes = [];
  for (let r = 0; r < rows; r++) {
    const y0 = (r + 0.5) * gap, pts = [];
    let phase = 0;
    for (let x = 0; x <= w; x += 0.2) {
      const d = dark(x, y0);
      phase += (0.25 + d * 2.6) * 0.2 * (rows / 40);
      pts.push([x, y0 + Math.sin(phase) * gap * 0.5 * d * strength]);
    }
    shapes.push({stroke: color, fill: null, subs: [{pts: simplify(pts, 0.04), closed: false}]});
  }
  return shapes;
}

// Layers of straight hatching: each darker level adds lines at another angle.
export function crosshatch(img, {rows = 40, levels = 3, invert = false, gamma = 1, color = "#1f2d3d"}) {
  const dark = sampler(img, invert, gamma), {w, h} = img, gap = Math.max(w, h) / rows, shapes = [];
  const angles = [45, -45, 0, 90];
  for (let L = 0; L < levels; L++) {
    const thr = (L + 1) / (levels + 1), a = angles[L % 4] * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), subs = [];
    const R = Math.hypot(w, h), off = L % 2 ? gap / 2 : 0;
    for (let d = -R + off; d <= R; d += gap) {
      let cur = null;
      for (let t = -R; t <= R; t += 0.5) {
        const x = w / 2 + t * ca - d * sa, y = h / 2 + t * sa + d * ca;
        const inside = x >= 0 && y >= 0 && x <= w && y <= h && dark(x, y) > thr;
        if (inside) { if (!cur) cur = [[x, y]]; cur[1] = [x, y]; }
        else if (cur) { if (cur.length > 1 && Math.hypot(cur[1][0] - cur[0][0], cur[1][1] - cur[0][1]) > 0.8) subs.push({pts: cur, closed: false}); cur = null; }
      }
      if (cur && cur.length > 1) subs.push({pts: cur, closed: false});
    }
    if (subs.length) shapes.push({stroke: color, fill: null, subs});
  }
  return shapes;
}

// Outlines where the picture crosses a darkness threshold (marching squares).
export function outline(img, {threshold = 0.5, invert = false, gamma = 1, color = "#1f2d3d", minLen = 6}) {
  const dark = sampler(img, invert, gamma), {w, h} = img;
  const W = w + 2, H = h + 2, f = new Float32Array(W * H);            // padded with "light" so shapes close at the edge
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[(y + 1) * W + x + 1] = dark(x, y) - threshold;
  for (let i = 0; i < W * H; i++) if (f[i] === 0) f[i] = -1e-6;
  for (let x = 0; x < W; x++) { f[x] = -1; f[(H - 1) * W + x] = -1; }
  for (let y = 0; y < H; y++) { f[y * W] = -1; f[y * W + W - 1] = -1; }
  const segs = new Map(), key = (x, y) => Math.round(x * 64) + "," + Math.round(y * 64);
  const lerp = (a, b) => a / (a - b);
  const add = (p, q) => { const k = key(p[0], p[1]); (segs.get(k) || segs.set(k, []).get(k)).push([p, q]); };
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = f[y * W + x], b = f[y * W + x + 1], c = f[(y + 1) * W + x + 1], d = f[(y + 1) * W + x];
    const idx = (a > 0 ? 8 : 0) | (b > 0 ? 4 : 0) | (c > 0 ? 2 : 0) | (d > 0 ? 1 : 0);
    if (idx === 0 || idx === 15) continue;
    const T = [x + lerp(a, b), y], Rr = [x + 1, y + lerp(b, c)], B = [x + lerp(d, c), y + 1], Lf = [x, y + lerp(a, d)];
    const e = {1: [[Lf, B]], 2: [[B, Rr]], 3: [[Lf, Rr]], 4: [[T, Rr]], 5: [[Lf, T], [B, Rr]], 6: [[T, B]], 7: [[Lf, T]],
      8: [[T, Lf]], 9: [[T, B]], 10: [[T, Rr], [B, Lf]], 11: [[T, Rr]], 12: [[Rr, Lf]], 13: [[Rr, B]], 14: [[B, Lf]]}[idx];
    for (const [p, q] of e) { add(p, q); add(q, p); }
  }
  const used = new Set(), subs = [];
  for (const [, list] of segs) for (const seg of list) {
    const id = key(seg[0][0], seg[0][1]) + ">" + key(seg[1][0], seg[1][1]);
    if (used.has(id)) continue;
    const pts = [seg[0], seg[1]];
    used.add(id); used.add(key(seg[1][0], seg[1][1]) + ">" + key(seg[0][0], seg[0][1]));
    for (let guard = 0; guard < 200000; guard++) {
      const tail = pts[pts.length - 1], kT = key(tail[0], tail[1]);
      const next = (segs.get(kT) || []).find(s => !used.has(kT + ">" + key(s[1][0], s[1][1])));
      if (!next) break;
      used.add(kT + ">" + key(next[1][0], next[1][1])); used.add(key(next[1][0], next[1][1]) + ">" + kT);
      pts.push(next[1]);
    }
    if (pts.length >= minLen) {
      const closed = key(pts[0][0], pts[0][1]) === key(pts.at(-1)[0], pts.at(-1)[1]);
      const sm = simplify(pts.map(p => [p[0] - 1, p[1] - 1]), 0.35);
      if (sm.length > 2) subs.push({pts: sm, closed});
    }
  }
  return subs.length ? [{stroke: color, fill: null, subs}] : [];
}
