// Lettering: text -> shapes. Single-line fonts give open pen strokes (quick to draw);
// outline fonts give closed rings that can be filled. Font data comes from
// tools/make_fonts.py: capitals are 21 tall, lines 32 apart, y grows downward.
import {FONT_INDEX, BUILTIN} from "./fontdata.js";

export const FONTS = FONT_INDEX;
export const fontInfo = id => FONT_INDEX.find(f => f.id === id) || FONT_INDEX[0];
const cache = new Map([[FONT_INDEX.find(f => !f.file).id, BUILTIN]]);
const loading = new Map();

export const fontReady = id => cache.has(fontInfo(id).id);
export const setFont = (id, data) => cache.set(id, data);       // tests put fonts in directly
// Fetch a font the first time it is wanted. Resolves true when it can be used.
export function loadFont(id) {
  const f = fontInfo(id);
  if (cache.has(f.id)) return Promise.resolve(true);
  if (!loading.has(f.id)) {
    loading.set(f.id, fetch(f.file).then(r => { if (!r.ok) throw new Error("font"); return r.json(); })
      .then(d => { cache.set(f.id, d); return true; })
      .catch(() => false)
      .finally(() => loading.delete(f.id)));
  }
  return loading.get(f.id);
}

// A letter the font lacks falls back to the same letter without its accent.
function glyph(font, ch) {
  const g = font.glyphs[ch];
  if (g) return g;
  const base = ch.normalize("NFD")[0];
  return base !== ch ? font.glyphs[base] || null : null;
}

// Returns shapes (y down, like SVG), one per text line so lines keep their order.
// fill: a colour to fill outline letters with (ignored by single-line fonts).
export function renderText(text, fontId, {lineGap = 1.3, align = "left", color = "#1f2d3d", spacing = 0, fill = null} = {}) {
  const info = fontInfo(fontId), font = cache.get(info.id) || BUILTIN, closed = font.kind === "outline", shapes = [];
  const space = (font.glyphs[" "] || [16])[0];
  const lines = text.replace(/\r/g, "").split("\n").map(l => [...l]);
  const adv = ch => { const g = glyph(font, ch); return (g ? g[0] : space) + spacing; };
  const widths = lines.map(l => l.reduce((w, ch) => w + adv(ch), 0));
  const maxW = Math.max(1, ...widths);
  lines.forEach((l, row) => {
    let x = align === "center" ? (maxW - widths[row]) / 2 : align === "right" ? maxW - widths[row] : 0;
    const y0 = row * 32 * lineGap, subs = [];
    for (const ch of l) {
      const g = glyph(font, ch);
      if (g) for (const p of g[1]) {
        const pts = [];
        for (let i = 0; i + 1 < p.length; i += 2) pts.push([x + p[i], y0 + p[i + 1]]);
        if (pts.length > 1) subs.push({pts, closed});
      }
      x += adv(ch);
    }
    // letters of a line share one shape with the non-zero rule, so overlapping script letters fill as one
    if (subs.length) shapes.push(closed ? {stroke: color, fill, rule: "nonzero", subs} : {stroke: color, fill: null, subs});
  });
  return shapes;
}
