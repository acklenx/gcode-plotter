// The pen on the screen, kept in step with the real one. The plotter reports where it is a few
// times a second; in between, the page moves the pen along the path it knows is being drawn, at
// the speed it is being drawn at, and corrects itself at each report. It also drives the copy of
// the driver boards' lights.
import {$, on} from "./util.js";
import {S} from "./app.js";
import {timeline} from "./plan.js";
import {liveLine} from "./follow.js";

const SEQ = [0x1, 0x3, 0x2, 0x6, 0x4, 0xC, 0x8, 0x9];      // the firmware's half-step order: which coils are on at each step
const AHEAD = 0.75;                                         // never run more than this many seconds past the last report
let tl = null, tlLines = null, tlKey = "";
let anchor = null;      // {i, f, at}: line and fraction along it at the last report, and when that was
let shown = {x: 0, y: 0, down: false}, tween = null;
let last = null;        // the last report, with the step counts that go with its coil phases

const now = () => performance.now();
function model(lines) {
  const st = S.settings, key = lines.length + "|" + st.maxSpeed + "|" + st.startSpeed + "|" + st.accel + "|" + st.penUp + "|" + st.penDown + "|" + st.areaH + "|" + st.homeDirY;
  if (lines !== tlLines || key !== tlKey) { tlLines = lines; tlKey = key; tl = timeline(lines, st); }
  return tl;
}
const lerp = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

// ---------- a move the app is about to send ----------
// Buttons and the cloud's tests raise "expectmove" with the lines just before they go out. The pen on the screen sets off along
// them at once, at the speeds the plotter will use (start speed, acceleration, top speed, the speed override), and each report
// from the plotter puts it back in step. Until 2026-12-21 it only glided to each report, so it trailed the real pen.
let ahead = null;       // {segs: [{a, b, sec}], at, total}
function moveSecs(d, st, g1) {
  const v = Math.max(0.1, g1 ? (st.drawSpeed || st.maxSpeed) : st.maxSpeed), v0 = Math.min(st.startSpeed || v, v), a = Math.max(0.1, st.accel || 10);
  const da = (v * v - v0 * v0) / (2 * a);
  if (2 * da >= d) return 2 * (Math.sqrt(v0 * v0 + a * d) - v0) / a;      // never reaches top speed
  return 2 * (v - v0) / a + (d - 2 * da) / v;
}
function expectMove(lines) {
  const st = S.settings, s = S.status;
  if (!st || !s || !st.maxSpeed || s.state === "drawing") return;
  let abs = true, x = s.x, y = s.y;
  const segs = [];
  for (const l of [].concat(lines)) {
    const u = String(l).trim().toUpperCase();
    if (/^G90\b/.test(u)) abs = true;
    else if (/^G91\b/.test(u)) abs = false;
    else if (/^G[01]\b/.test(u)) {
      const val = k => { const m = new RegExp(k + "(-?[\\d.]+)").exec(u); return m ? +m[1] : null; };
      const nx = val("X"), ny = val("Y");
      const tx = nx === null ? x : abs ? nx : x + nx, ty = ny === null ? y : abs ? ny : y + ny, d = Math.hypot(tx - x, ty - y);
      if (d > 0.01) segs.push({a: [x, y], b: [tx, ty], sec: moveSecs(d, st, /^G1\b/.test(u))});
      x = tx; y = ty;
    }
  }
  if (!segs.length) return;
  ahead = {segs, at: now(), total: segs.reduce((n, g) => n + g.sec, 0)};
  tween = null;
  shown.x = segs[0].a[0]; shown.y = segs[0].a[1];
}
// where the expected move puts the pen after `sec` seconds
function aheadAt(sec) {
  for (const g of ahead.segs) { if (sec < g.sec) return lerp(g.a, g.b, sec / g.sec); sec -= g.sec; }
  const g = ahead.segs[ahead.segs.length - 1];
  return g.b;
}
// how many seconds into the expected move a reported place is: its nearest point on the path
function aheadSecs(x, y) {
  let best = Infinity, at = 0, t0 = 0;
  for (const g of ahead.segs) {
    const [a, b] = [g.a, g.b], L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const f = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / L2)) : 0;
    const p = lerp(a, b, f), dd = (p[0] - x) ** 2 + (p[1] - y) ** 2;
    if (dd < best) { best = dd; at = t0 + f * g.sec; }
    t0 += g.sec;
  }
  return {at, off: Math.sqrt(best)};
}

// A report has come in.
function onStatus() {
  const st = S.status;
  if (!S.online || !st) { anchor = null; ahead = null; return; }
  if (last && last.st === st) return;                 // the page redraws itself often; only a new report from the plotter counts
  if (!last) { shown.x = st.x; shown.y = st.y; shown.down = !!st.pen; }          // the first report: start where the pen is
  last = {st, at: now(), sx: Math.round(st.x * S.settings.stepsPerMmX), sy: Math.round(st.y * S.settings.stepsPerMmY)};
  if (ahead && st.state !== "drawing") {
    const speed = (st.override || 100) / 100, gone = (now() - ahead.at) / 1000 * speed, end = ahead.segs[ahead.segs.length - 1].b;
    const atEnd = Math.hypot(st.x - end[0], st.y - end[1]) < 0.3;
    if (st.state === "idle" && atEnd) { ahead = null; tween = null; shown.x = st.x; shown.y = st.y; shown.down = !!st.pen; return; }
    if (st.state === "idle" && !atEnd) {
      if (gone < 0.6) return;                                                             // a report from before it set off
      if (aheadSecs(st.x, st.y).at < 0.01 && gone < ahead.total + 1.5) return;            // still at the start: not under way yet
      // otherwise it stopped part way: follow the reports again (below)
    }
    if (st.state !== "idle") {
      const {at, off} = aheadSecs(st.x, st.y);
      if (off < 2) { ahead.at = now() - at / speed * 1000; shown.down = !!st.pen; return; }      // in step again from here
    }
    ahead = null;      // it did something else (stopped, another command): follow the reports again
  }
  const job = st.state === "drawing" ? liveLine(st) : null;
  if (job) {
    const m = model(job.lines), i = Math.min(job.i, m.end.length - 1), a = m.start[i], b = m.end[i];
    const L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    // how far along this line the pen really is: its reported place, dropped onto the line
    const f = L2 > 1e-6 ? Math.max(0, Math.min(1, ((st.x - a[0]) * (b[0] - a[0]) + (st.y - a[1]) * (b[1] - a[1])) / L2)) : 0;
    anchor = {i, f, at: now(), m};
    tween = null;
  } else {
    // jogging, a command sent by hand, paused: glide to the reported place instead of jumping
    anchor = null;
    if (Math.hypot(st.x - shown.x, st.y - shown.y) > 0.02) tween = {from: [shown.x, shown.y], to: [st.x, st.y], at: now(), ms: 260};
    else { tween = null; shown.x = st.x; shown.y = st.y; }
    shown.down = !!st.pen;
  }
}

function frame() {
  requestAnimationFrame(frame);
  if (!S.paper || !S.online || !S.status) return;
  const t = now();
  let progress;
  if (anchor) {
    const m = anchor.m, speed = (S.status.override || 100) / 100;
    let left = Math.min(AHEAD, (t - anchor.at) / 1000) * speed, i = anchor.i, f = anchor.f;
    for (;;) {
      const rest = m.sec[i] * (1 - f);
      if (left < rest || i >= m.end.length - 1) { f = m.sec[i] > 0 ? Math.min(1, f + left / m.sec[i]) : 1; break; }
      left -= rest; i++; f = 0;
    }
    const p = lerp(m.start[i], m.end[i], f);
    shown = {x: p[0], y: p[1], down: m.pen[i]};
    const plan = S.plan;
    if (plan && plan.lineDist && plan.jobLines === tlLines.length) {
      const d0 = plan.lineDist[Math.min(i, plan.lineDist.length - 1)], d1 = plan.lineDist[Math.min(i + 1, plan.lineDist.length - 1)];
      progress = d0 + (d1 - d0) * f;
    }
  } else if (ahead) {
    const speed = (S.status.override || 100) / 100, p = aheadAt(Math.min(ahead.total, (t - ahead.at) / 1000 * speed));
    shown.x = p[0]; shown.y = p[1];
  } else if (tween) {
    const f = Math.min(1, (t - tween.at) / tween.ms), p = lerp(tween.from, tween.to, f);
    shown.x = p[0]; shown.y = p[1];
    if (f >= 1) tween = null;
  }
  const pen = S.paper.pen;
  if (!pen || Math.abs(pen.x - shown.x) > 0.005 || Math.abs(pen.y - shown.y) > 0.005 || pen.down !== shown.down) S.paper.set({pen: {x: shown.x, y: shown.y, down: shown.down}});
  if (progress !== undefined && !S.uploading && Math.abs((S.paper.progress || 0) - progress) > 0.01) S.paper.set({progress});
  lights(t);
}
// true while the page is working out the progress itself, between reports
export const predicting = () => !!anchor;

// ---------- the lights ----------
// Each driver board has four red lights, A to D, one per coil of its motor. The plotter says which
// half-step each motor was on at its last report; the pen on the screen has moved on since, so the
// lights are worked out for where it is now.
const lit = {};
function setLed(id, on) { if (lit[id] === on) return; lit[id] = on; const el = $(id); if (el) el.classList.toggle("on", on); }
const MORSE = {cq: "1110101110100011101110101110000000", sos: "1010100011101110111000101010000000"};
function statusLight(t, code) {
  if (code === 1) return true;                                         // connected: steady
  if (code === 2 || code === 7) return Math.floor(t / 60) % 2 === 0;   // talking, joining: fast
  if (code === 3 || code === 6) return MORSE.sos[Math.floor(t / 90) % 34] === "1";
  if (code === 4) return MORSE.cq[Math.floor(t / 110) % 34] === "1";
  if (code === 5) return false;                                        // dark
  return t % 2000 < 1000;                                              // waiting: slow
}
const LED_TEXT = ["Waiting (slow flash)", "Connected (steady)", "Talking (fast flash)", "Problem (SOS)", "Calling CQ: own network, nobody connected", "Dark: about to change network", "Could not join Wi-Fi (SOS)", "Joining Wi-Fi (fast flash)"];
function lights(t) {
  const st = S.status, cfg = S.settings;
  if (!last || !st) return;
  const powered = st.motors === undefined ? st.state !== "idle" : !!st.motors;
  const ph = st.ph || [0, 0];
  const dx = Math.round(shown.x * cfg.stepsPerMmX) - last.sx, dy = Math.round(shown.y * cfg.stepsPerMmY) - last.sy;
  const bits = [SEQ[(((ph[0] + dx * (cfg.invertX ? -1 : 1)) % 8) + 8) % 8], SEQ[(((ph[1] + dy * (cfg.invertY ? -1 : 1)) % 8) + 8) % 8]];
  for (let a = 0; a < 2; a++) for (let c = 0; c < 4; c++) setLed("led" + "XY"[a] + "ABCD"[c], powered && !!(bits[a] >> c & 1));
  setLed("ledPen", !!shown.down);
  const code = st.led === undefined ? 1 : st.led;
  setLed("ledStatus", statusLight(t, code));
  const lab = $("ledStatusText");
  if (lab && lab.dataset.code !== String(code)) { lab.dataset.code = String(code); lab.textContent = LED_TEXT[code] || ""; }
}

export function initLive() {
  window.__live = () => ({anchor: anchor && {i: anchor.i, f: anchor.f, age: now() - anchor.at, sec: anchor.m.sec[anchor.i], start: anchor.m.start[anchor.i], end: anchor.m.end[anchor.i]}, shown: {...shown}, tween: !!tween, ahead: !!ahead});      // for the automated tests
  on("status", () => setTimeout(onStatus, 0));       // after the line-by-line view has found its place
  on("expectmove", expectMove);
  requestAnimationFrame(frame);
}
