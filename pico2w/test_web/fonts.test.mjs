// Lettering fonts, text layout and the fill engine: plain node, no browser.
//   node test_web/fonts.test.mjs
import fs from "fs";
import path from "path";
import {fileURLToPath} from "url";
import {FONTS, renderText, setFont, fontReady} from "../web-src/js/text.js";
import {hatch} from "../web-src/js/geom.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web-src", "letters");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL", m); } };
const len = polys => polys.reduce((t, p) => t + p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0), 0);
const area = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);

ok(FONTS.length >= 25, "a good list of fonts: " + FONTS.length);
ok(FONTS.filter(f => f.kind === "line").length >= 10 && FONTS.filter(f => f.kind === "outline").length >= 12, "both kinds are well represented");
ok(new Set(FONTS.map(f => f.id)).size === FONTS.length && new Set(FONTS.map(f => f.name)).size === FONTS.length, "ids and names are unique");
ok(fontReady("futural") && !fontReady("poster"), "only the default font is built in");

const ASCII = Array.from({length: 94}, (_, i) => String.fromCharCode(33 + i)).join("");
for (const f of FONTS) {
  if (f.file) {
    const p = path.join(dir, path.basename(f.file));
    ok(fs.existsSync(p), f.id + " has its data file");
    setFont(f.id, JSON.parse(fs.readFileSync(p, "utf8")));
  }
  ok(f.prev.length > 0 && f.prev.every(p => p.length >= 4), f.id + " has a preview");
  const sh = renderText(ASCII, f.id);
  const subs = sh.flatMap(s => s.subs);
  ok(sh.length === 1 && subs.length > 94, f.id + " draws every ASCII character");
  ok(subs.every(s => s.closed === (f.kind === "outline")), f.id + " paths are " + (f.kind === "outline" ? "closed" : "open"));
  const ys = renderText("HEX", f.id).flatMap(s => s.subs).flatMap(s => s.pts.map(p => p[1]));
  const top = Math.min(...ys), bot = Math.max(...ys);
  ok(Math.abs(top - 1) < 1.6 && bot > 19 && bot < 26.5, `${f.id} capitals reach the cap line and sit near the baseline (${top.toFixed(1)}..${bot.toFixed(1)})`);
  ok(subs.every(s => s.pts.every(p => isFinite(p[0]) && isFinite(p[1]))), f.id + " has no bad numbers");
}

// connected scripts: in a lowercase word each letter's exit stroke ends where the next letter begins, so the writing joins
for (const id of ["scripts", "cursive", "scriptc"]) {
  const bad = [];
  for (const a of "abcdefghijklmnopqrstuvwxyz") for (const b of "mnhkl") {      // these start with a stroke from their left edge
    const ends = renderText(a, id)[0].subs.flatMap(s => [s.pts[0], s.pts[s.pts.length - 1]]);
    const exit = ends.reduce((p, q) => (q[0] > p[0] ? q : p));
    const pair = renderText(a + b, id)[0].subs, mine = renderText(a, id)[0].subs.length;
    const start = pair.slice(mine).flatMap(s => [s.pts[0], s.pts[s.pts.length - 1]]).reduce((p, q) => (q[0] < p[0] ? q : p));
    if (Math.hypot(start[0] - exit[0], start[1] - exit[1]) > 0.6) bad.push(`${a}${b} ${(start[0] - exit[0]).toFixed(1)}`);
  }
  ok(!bad.length, `${id}: letters join (the next letter starts where the last one leaves): ${bad.slice(0, 8).join(", ")}`);
}

// layout
const two = renderText("Hi\nthere", "futural", {align: "center"});
ok(two.length === 2, "one shape per line");
const bx = sh => { const xs = sh.subs.flatMap(s => s.pts.map(p => p[0])); return [Math.min(...xs), Math.max(...xs)]; };
const [a0, a1] = bx(two[0]), [b0, b1] = bx(two[1]);
ok(Math.abs((a0 + a1) / 2 - (b0 + b1) / 2) < 3, "centred lines share a middle");
const right = renderText("Hi\nthere", "futural", {align: "right"});
ok(Math.abs(bx(right[0])[1] - bx(right[1])[1]) < 3, "right-aligned lines share a right edge");
ok(bx(renderText("AB", "futural", {spacing: 10})[0])[1] - bx(renderText("AB", "futural")[0])[1] === 10, "letter spacing widens the gap");
ok(renderText("é", "futural").length === 1 && renderText("é", "futural")[0].subs.length === renderText("e", "futural")[0].subs.length, "a missing accented letter falls back to the plain one");
ok(renderText("é", "poster")[0].subs.length > renderText("e", "poster")[0].subs.length, "outline fonts have real accented letters");
ok(renderText("日本", "futural").length === 0, "unknown characters are skipped");
const filled = renderText("AO", "poster", {color: "#111111", fill: "#c62828"})[0];
ok(filled.fill === "#c62828" && filled.stroke === "#111111" && filled.rule === "nonzero", "outline text carries its fill and the non-zero rule");
ok(renderText("AO", "futural", {fill: "#c62828"})[0].fill === null, "single-line text is never filled");

// fill engine
const sq = (x, y, s, cw) => { const r = [[x, y], [x + s, y], [x + s, y + s], [x, y + s]]; return cw ? r.reverse() : r; };
const outer = sq(0, 0, 10), hole = sq(3, 3, 4, true), same = sq(3, 3, 4);
ok(Math.abs(len(hatch([outer], 0.5, 0)) * 0.5 - 100) < 1, "hatch length x spacing equals the area");
ok(Math.abs(len(hatch([outer, hole], 0.5, 0)) * 0.5 - 84) < 1, "even-odd leaves the hole empty");
ok(Math.abs(len(hatch([outer, hole], 0.5, 0, {rule: "nonzero"})) * 0.5 - 84) < 1, "non-zero leaves an opposite-direction hole empty");
ok(Math.abs(len(hatch([outer, same], 0.5, 0, {rule: "nonzero"})) * 0.5 - 100) < 1, "non-zero fills an overlapping same-direction ring");
ok(Math.abs(len(hatch([outer, sq(6, 6, 10)], 0.5, 30, {rule: "nonzero"})) * 0.5 - 184) < 3, "non-zero fills overlapping shapes once");
const plain = hatch([outer, hole], 0.4, 0), linked = hatch([outer, hole], 0.4, 0, {link: true});
ok(plain.every(p => p.length === 2), "plain hatch is separate lines");
ok(linked.length <= 4 && linked.length < plain.length / 8, `solid fill joins rows into few strokes (${linked.length} instead of ${plain.length})`);
ok(Math.abs(len(linked) - len(plain)) < plain.length * 0.4 * 3.01, "joined rows add only short turns");
ok(linked.every(p => p.every((q, i) => !i || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) <= 10.01)), "no joined stroke jumps across the hole");
for (const id of ["poster", "brush", "shadow", "arcade"]) {
  const rings = renderText("Bag", id)[0].subs.map(s => s.pts);
  const h1 = hatch(rings, 0.3, 45, {rule: "nonzero"}), ink = len(h1) * 0.3, box = rings.flat();
  const w = Math.max(...box.map(p => p[0])) - Math.min(...box.map(p => p[0]));
  ok(ink > 40 && ink < w * 30 * 0.8, `${id}: filled letters cover a sensible area (${ink.toFixed(0)})`);
  ok(ink <= rings.reduce((s, r) => s + area(r), 0) + 1, id + ": fill never exceeds the outlines' total area");
  const l1 = hatch(rings, 0.3, 45, {rule: "nonzero", link: true});
  ok(l1.length < h1.length / 3, `${id}: solid fill needs far fewer strokes (${l1.length} vs ${h1.length})`);
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
