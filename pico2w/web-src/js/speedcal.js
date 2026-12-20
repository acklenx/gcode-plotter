// Speed calibration: finds, with a person watching, how fast this plotter can go before a motor stalls.
//
// The plotter cannot feel a stall, so the person presses "It stalled". Everything is arranged so that how quickly they press does not matter:
// speeds go up in STEPS, each step is run for a while, and in the deciding runs there is a pause after every step. A press during a step or
// during the pause after it counts for that step.
//
// The order, and why:
//   1. Reference. The pen is driven gently into the stops at the home corner (or found with the limit switches). After that a stall costs
//      nothing: the routine drives back to the stops by itself and knows where it is again.
//   2. Top speed, X then Y, with a gentle acceleration so the acceleration cannot be what stalls it. A coarse staircase over the whole
//      travel finds roughly where it stalls; a fine one, from just below, with pauses, finds it exactly.
//   3. Acceleration, X then Y, at the top speed just found (with its safety margin), in short strokes.
//   4. Both axes together at the new numbers, as a check. If that stalls, the numbers are lowered and it is run again.
//   5. Optional: the rails, zone by zone, each pushed past the safe speed, to find the tight places.
// What was found is saved in the plotter (top speed, drawing speed, acceleration) and remembered here (prefs "speedcal"), so the next run
// starts from it and the Speed card can show it.
import {$, h, toast, dialog, prefs} from "./util.js";
import {api} from "./api.js";
import {S, jobActive, loadSettings} from "./app.js";
import {homeXY} from "./geom.js";

export const SC = {edge: 3, coarse: 1.2, fine: 1.05, pauseMs: 1500, vCap: 60, speedKeep: 0.8, accRatio: 1.4, accKeep: 0.7, accCap: 1000, gentleAcc: 15, gentleStart: 2.5,
  refSpeed: 5, push: 12, zone: 20, zoneUp: [1, 1.15, 1.3, 1.45, 1.6]};
const L = "XY", r1 = v => +v.toFixed(1), f = v => +v.toFixed(2);
// a staircase of values: from, each `ratio` times the last, up to `to`
export const stairs = (from, ratio, to) => { const out = []; for (let v = from; v <= to * 1.0001 && out.length < 60; v *= ratio) out.push(+v.toFixed(2)); return out; };
// the plotter as this routine sees it: for each axis, where home is, which way is away from it, and how far the tests may go
export function scGeom(st) {
  const home = homeXY(st), area = [st.areaW, st.areaH];
  return [0, 1].map(a => ({home: home[a], away: home[a] > 0 ? -1 : 1, area: area[a], span: area[a] - 2 * SC.edge, at: d => f(home[a] + (home[a] > 0 ? -1 : 1) * d)}));
}
// the fastest a move of `d` mm can get with this acceleration: it has to slow down again by the end
export const reach = (d, acc, start) => Math.sqrt(start * start + acc * d);
const tag = (k, lines) => lines.map(l => `${l} ;s${k}`);

// Back to the stops at the home corner on one axis (or both), and call that home.
// lost = true after a stall: where the pen is, is not known, so it is pushed toward the stop for more than the whole travel (the motor buzzes
// against the stop for the rest). Otherwise the pen goes to where home is counted to be and is pushed only `push` mm further.
export function refLines(st, axes, lost = true) {
  const g = scGeom(st), out = [`M203 S${SC.refSpeed}`, `M204 S${SC.gentleAcc}`, `M205 S${Math.min(SC.gentleStart, SC.refSpeed)}`, "M5"];
  if (st.endstops) return out.concat("G28", "G90", ...axes.map(a => `G0 ${L[a]}${g[a].at(SC.edge)}`));
  if (!lost) out.splice(0, 1, `M203 S${Math.max(SC.refSpeed, Math.min(st.maxSpeed, 8))}`, "G90", ...axes.map(a => `G0 ${L[a]}${g[a].home}`), `M203 S${SC.refSpeed}`);      // back to where home is counted to be at a speed the plotter is known to manage, then the gentle push
  out.push("G91");
  for (const a of axes) out.push(`G0 ${L[a]}${f(-g[a].away * (lost ? g[a].area + 15 : SC.push))}`);
  out.push("G90");
  for (const a of axes) out.push(`G92 ${L[a]}${g[a].home}`, `G0 ${L[a]}${g[a].at(SC.edge)}`);
  return out;
}
// One axis, the whole travel there and back, once at each speed.
export function speedStair(st, a, speeds, pauseMs) {
  const g = scGeom(st)[a], out = [`M204 S${SC.gentleAcc}`, `M205 S${SC.gentleStart}`, "M5", "G90"];
  speeds.forEach((v, k) => out.push(...tag(k, [`M203 S${v}`, `G0 ${L[a]}${g.at(SC.edge + g.span)}`, `G0 ${L[a]}${g.at(SC.edge)}`].concat(pauseMs ? [`G4 P${pauseMs}`] : []))));
  return out;
}
// One axis, short strokes in the middle of its travel at the chosen top speed, two there-and-backs at each acceleration, a pause after each.
export function accelStair(st, a, accs, v, start) {
  const g = scGeom(st)[a], mid = SC.edge + g.span / 2, out = [`M203 S${v}`, `M205 S${start}`, "M5", "G90", `G0 ${L[a]}${g.at(mid)}`];
  accs.forEach((acc, k) => {
    const half = Math.min(g.span / 2, Math.max(8, (v * v / acc + 6) / 2)), step = [`M204 S${acc}`];      // long enough to get up to speed
    for (let i = 0; i < 2; i++) step.push(`G0 ${L[a]}${g.at(mid + half)}`, `G0 ${L[a]}${g.at(mid - half)}`);
    out.push(...tag(k, step.concat(`G0 ${L[a]}${g.at(mid)}`, `G4 P${SC.pauseMs}`)));
  });
  return out;
}
// Both axes at once: corner to corner and round the edge, twice.
export function checkLines(st, v, acc, start) {
  const g = scGeom(st), p = (dx, dy) => `G0 X${g[0].at(SC.edge + dx * g[0].span)} Y${g[1].at(SC.edge + dy * g[1].span)}`;
  const lap = [p(1, 1), p(0, 0), p(1, 0), p(1, 1), p(0, 1), p(0, 0)];
  return [`M203 S${v}`, `M204 S${acc}`, `M205 S${start}`, "M5", "G90", ...tag(0, lap.concat(lap))];
}
// The zones of an axis, and the staircase for one of them: short strokes inside the zone, a pause after each speed.
export const zonesOf = span => { const n = Math.max(1, Math.round(span / SC.zone)); return Array.from({length: n}, (_, i) => [SC.edge + i * span / n, SC.edge + (i + 1) * span / n]); };
export function zoneStair(st, a, [d0, d1], speeds, safe, acc, start) {
  const g = scGeom(st)[a], out = [`M203 S${safe}`, `M204 S${acc}`, `M205 S${start}`, "M5", "G90", `G0 ${L[a]}${g.at(d0)}`];
  speeds.forEach((v, k) => out.push(...tag(k, [`M203 S${v}`, `G0 ${L[a]}${g.at(d1)}`, `G0 ${L[a]}${g.at(d0)}`, `G0 ${L[a]}${g.at(d1)}`, `G0 ${L[a]}${g.at(d0)}`, `G4 P${SC.pauseMs}`])));
  return out;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
class Quit extends Error {}
class Again extends Error {}      // "Restart this step": the stage that was running is begun again
// A box that stays open while something runs. show() returns what was pressed; close() ends it from outside.
function box() {
  const dlg = $("dlg");
  let done = null;
  return {
    show(title, body, buttons) {
      return new Promise(resolve => {
        done = v => { done = null; if (dlg.open) dlg.close(); resolve(v); };
        $("dlgTitle").textContent = title;
        $("dlgBody").replaceChildren(...body.filter(Boolean));
        $("dlgBtns").replaceChildren(...buttons.map(b => h("button", {type: "button", class: "btn " + (b.kind || ""), id: b.id, text: b.label, onclick: () => done && done(b.value)})));
        dlg.oncancel = e => e.preventDefault();      // Escape must not close a box that is watching a moving machine
        if (!dlg.open) dlg.showModal();
      });
    },
    close(v) { if (done) done(v); },
  };
}
async function idle() { for (let i = 0; i < 400 && !(S.status && S.status.state === "idle" && !jobActive()); i++) await sleep(150); }
// The status the page holds can be a second old. Before anything is sent, ask the plotter itself until it says it is idle (a move that was
// just sent may still be finishing), for up to `ms`. False if it never does.
export async function freshIdle(ms = 20000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) {
    try { const st = await api.status(); S.status = st; if (st.state === "idle" && !(st.job && st.job.active)) return true; } catch (e) { /* try again */ }
  }
  return false;
}
// Run lines as a job and wait until it is over. False if it was stopped from outside (the Stop button).
async function run(name, lines) {
  S.uploading = true;
  try { await api.runJob(name, lines); } finally { S.uploading = false; }
  // Ask the plotter itself: the job has been started, so what it says is about this job. A short job can start and end between two of the
  // page's status polls; waiting to see it active then cost 6 s (seen with 54.1 steps per mm, where the reference push is quicker).
  for (;;) {
    try { const st = await api.status(); S.status = st; if (!(st.job && st.job.active)) break; } catch (e) { if (!S.online) break; }
    await sleep(200);
  }
  await idle();
}
// Run a staircase with the "It stalled" box open. Returns the step that was running when it was pressed, or -1 if it ran to the end.
async function watch(title, text, lines, stepText) {
  const b = box(), note = h("p", {id: "scStep", class: "scstep", "aria-live": "polite", text: "Starting…"});
  const pressed = b.show(title, [h("p", {text}), note, h("p", {class: "note", text: "Press the moment a motor buzzes and stops turning, or the pen stops short. A late press is fine: it is the step that counts, and there is time."})],
    [{label: "Give up", value: "quit", kind: "ghost"}, {label: "Restart this step", value: "restart", kind: "ghost", id: "scRestart"}, {label: "It stalled", value: "stall", kind: "primary big", id: "scStall"}]);
  const stepOf = st => { const m = /;s(\d+)/.exec((st && st.now) || ""); return m ? +m[1] : -1; };
  let step = -1, over = false;
  const job = (async () => {
    S.uploading = true;
    try { await api.runJob(title, lines); } finally { S.uploading = false; }
    for (let i = 0; i < 40 && !jobActive() && !over; i++) await sleep(150);
    while (jobActive() && !over) {
      const k = stepOf(S.status);
      if (k >= 0 && k !== step) { step = k; note.textContent = stepText(k); note.dataset.step = k; }
      await sleep(120);
    }
    if (!over) b.close("end");
  })();
  const what = await pressed;
  over = true;
  if (what === "stall" || what === "quit" || what === "restart") {
    let now = step;
    try { const st = await api.status(); if (stepOf(st) >= 0) now = stepOf(st); await api.stop(); } catch (e) { /* the job may have just ended */ }
    step = now;
  }
  await job.catch(() => {});
  await idle();
  if (what === "quit") throw new Quit();
  if (what === "restart") throw new Again();
  return what === "stall" ? Math.max(0, step) : -1;
}

// What a calibration found is about one plotter, and a phone may be used with several: it is kept under that plotter's own id.
const calKey = () => "speedcal." + ((S.settings && S.settings.id) || "plotter");
export const speedCalResult = () => prefs.get(calKey(), null);
// A few lines that say what the last calibration found.
export function speedCalSummary(r = speedCalResult()) {
  if (!r) return "";
  const ax = a => { const x = r.axes[a], bits = [];      // a stage that has not been run for this plotter is simply left out
    if (x.vOk) bits.push(`top speed ${x.vStall ? "stalls at " + r1(x.vStall) : "no stall up to " + r1(x.vOk)} mm/s`);
    if (x.aOk) bits.push(`acceleration ${x.aStall ? "stalls at " + Math.round(x.aStall) : "no stall up to " + Math.round(x.aOk)} mm/s²`);
    return `${L[a]}: ${bits.length ? bits.join("; ") : "speed and acceleration not measured"}`; };
  const tight = [0, 1].flatMap(a => (r.axes[a].zones || []).filter(z => z.vStall).map(z => `${L[a]} ${Math.round(z.from)} to ${Math.round(z.to)} mm (${r1(z.vStall)} mm/s)`));
  return `Last speed calibration, ${r.when}. ${ax(0)}. ${ax(1)}.` + (r.maxSpeed && r.accel ? ` Worked out: top speed ${r1(r.maxSpeed)} mm/s, acceleration ${Math.round(r.accel)} mm/s².` : "") +
    (r.mapped ? (tight.length ? ` Tight places, from home: ${tight.join("; ")}.` : " Rails mapped: no tight place found.") : "");
}

// The same as a picture. For each axis: a bar as long as the fastest step that did not stall, a red mark where it stalled (if it did),
// and a line at what was saved. The same for acceleration. If the rails were mapped, a strip for each axis, zone by zone: green where
// nothing stalled, amber to red where it did, with the speed it stalled at. Colours and type come from app.css (.sccal).
export function speedCalChart(r = speedCalResult()) {
  if (!r) return "";
  const W = 360, x0 = 22, x1 = W - 8, out = [], esc = t => String(t).replace(/[<&]/g, "");
  let y = 0;
  const bars = (title, unit, ok, stall, kept, fmt) => {
    if (!r.axes[0][ok] && !r.axes[1][ok]) return;      // this stage has not been run for this plotter
    const top = Math.max(...[0, 1].map(a => r.axes[a][stall] || r.axes[a][ok] || 0), kept || 0) * 1.12 || 1, X = v => x0 + (x1 - x0) * v / top;
    out.push(`<text class="t" x="0" y="${y + 10}">${esc(title)}</text>`);
    y += 15;
    for (const a of [0, 1]) {
      const A = r.axes[a], v = A[ok] || 0, s = A[stall];
      out.push(`<text class="ax" x="0" y="${y + 10}">${L[a]}</text><rect class="bg" x="${x0}" y="${y}" width="${x1 - x0}" height="13" rx="2"/><rect class="ok" x="${x0}" y="${y}" width="${(X(v) - x0).toFixed(1)}" height="13" rx="2"/>`);
      if (s) out.push(`<rect class="stall" x="${(X(s) - 1.5).toFixed(1)}" y="${y - 2}" width="3" height="17"/><text class="n" x="${(X(s) + (X(s) > x1 - 60 ? -4 : 4)).toFixed(1)}" y="${y + 10}"${X(s) > x1 - 60 ? ' text-anchor="end"' : ""}>${esc("stalled " + fmt(s))}</text>`);
      out.push(`<text class="in" x="${x0 + 4}" y="${y + 10}">${esc(v ? (s ? "" : "no stall up to ") + fmt(v) : "not measured")}</text>`);
      y += 18;
    }
    if (kept) { out.push(`<line class="kept" x1="${X(kept).toFixed(1)}" y1="${y - 38}" x2="${X(kept).toFixed(1)}" y2="${y - 2}"/><text class="k" x="${X(kept).toFixed(1)}" y="${y + 8}" text-anchor="middle">${esc("worked out " + fmt(kept) + " " + unit)}</text>`); y += 12; }
    y += 8;
  };
  bars("Top speed", "mm/s", "vOk", "vStall", r.maxSpeed, v => String(r1(v)));
  bars("Acceleration", "mm/s²", "aOk", "aStall", r.accel, v => String(Math.round(v)));
  if (r.mapped) {
    out.push(`<text class="t" x="0" y="${y + 10}">Rails, from home</text>`);
    y += 15;
    const longest = Math.max(1, ...[0, 1].map(a => { const zs = r.axes[a].zones || []; return zs.length ? zs[zs.length - 1].to : 0; }));      // both strips to one scale
    for (const a of [0, 1]) {
      const zs = r.axes[a].zones || [];
      if (!zs.length) continue;
      const far = zs[zs.length - 1].to, X = d => x0 + (x1 - x0) * d / longest, worst = Math.min(...zs.map(z => z.vStall || Infinity));
      out.push(`<text class="ax" x="0" y="${y + 12}">${L[a]}</text>`);
      for (const z of zs) {
        const k = !z.vStall ? "free" : z.vStall === worst ? "worst" : "tight";
        out.push(`<rect class="z ${k}" x="${X(z.from).toFixed(1)}" y="${y}" width="${(X(z.to) - X(z.from) - 1).toFixed(1)}" height="18" rx="2"/>` +
          `<text class="zn" x="${((X(z.from) + X(z.to)) / 2).toFixed(1)}" y="${y + 13}" text-anchor="middle">${z.vStall ? r1(z.vStall) : "ok"}</text>`);
      }
      out.push(`<text class="n" x="${x0}" y="${y + 29}">0</text><text class="n" x="${X(far).toFixed(1)}" y="${y + 29}" text-anchor="end">${Math.round(far)} mm</text>`);
      y += 36;
    }
    out.push(`<text class="n" x="0" y="${y + 6}">Each zone: the speed it stalled at, in mm/s, or ok. Red is the worst.</text>`);
    y += 12;
  }
  return `<svg class="sccal" viewBox="0 -2 ${W} ${y + 4}" role="img" aria-label="${esc(speedCalSummary(r))}">${out.join("")}</svg>`;
}

// The stages, each of which can be run alone. What a stage finds goes into `res` (which starts as what the last calibration found for this plotter),
// so a single stage adds to what is known and does not throw the rest away.
export const SC_STAGES = [["all", "Everything, in order"], ["vx", "Top speed, X"], ["vy", "Top speed, Y"], ["ax", "Acceleration, X"], ["ay", "Acceleration, Y"],
  ["check", "Check: both together"], ["mx", "Rail map, X"], ["my", "Rail map, Y"]];

export async function speedCal() {
  const st0 = S.settings;
  if (!S.online || !S.status || S.status.state !== "idle" || jobActive()) return toast("Wait until the plotter is idle.", "err");
  const before = {maxSpeed: st0.maxSpeed, drawSpeed: st0.drawSpeed, startSpeed: st0.startSpeed, accel: st0.accel, softLimits: st0.softLimits};
  const known = speedCalResult(), g = scGeom(st0);
  if (g[0].span < 30 || g[1].span < 30) return toast("The drawing area is too small for this test.", "err");
  // ---- the menu: where each test starts, and which stage to run ----
  const num = (id, label, v, unit) => { const i = h("input", {id, type: "number", inputmode: "decimal", step: 0.1, min: 0.5, value: r1(v), "aria-label": label}); return {i, el: h("label", {class: "scfield"}, h("span", {text: `${label} (${unit})`}), i)}; };
  const vFrom = a => Math.max(2, known && known.axes[a].vOk ? known.axes[a].vOk * 0.7 : before.maxSpeed * 0.6);
  const fx = num("scFromX", "Top speed test starts at, X", vFrom(0), "mm/s"), fy = num("scFromY", "Top speed test starts at, Y", vFrom(1), "mm/s");
  const fa = num("scFromA", "Acceleration test starts at", Math.max(5, known && known.axes[0].aOk ? Math.min(known.axes[0].aOk, known.axes[1].aOk || 1e9) * 0.5 : Math.min(before.accel, SC.gentleAcc) * 0.6), "mm/s²");
  const fz = num("scFromZ", "Rail map tests each zone from", (known && Math.min(known.axes[0].vOk || 1e9, known.axes[1].vOk || 1e9) < 1e9) ? Math.min(known.axes[0].vOk || 1e9, known.axes[1].vOk || 1e9) : before.maxSpeed, "mm/s");
  const stage = await dialog({title: "Calibrate speed", body: [
    h("p", {text: "Each test runs faster and faster in steps, and you press It stalled when a motor buzzes and stops. Run everything in order, or any one stage. Set where each test starts, so that it does not crawl through speeds you know are fine."}),
    h("div", {class: "scfields"}, fx.el, fy.el, fa.el, fz.el),
    h("p", {class: "note", text: st0.endstops ? "It uses the limit switches to find its place again after a stall." : "It drives the pen gently into the stops at the home corner at the start and after a stall, to know where it is: the motors buzz against the stop, a few seconds at the start, up to half a minute after a stall. Park the pen at home with home set, and take the pen out."}),
    known ? h("p", {class: "note", text: speedCalSummary(known)}) : null],
    buttons: [{label: "Cancel", value: null, kind: "ghost"}].concat(SC_STAGES.map(([v, label], k) => ({label, value: v, kind: k ? "ghost" : "primary"})))});
  if (!stage) return;
  const from = {v: [+fx.i.value || vFrom(0), +fy.i.value || vFrom(1)], a: Math.max(0.5, +fa.i.value || 5), z: Math.max(0.5, +fz.i.value || before.maxSpeed)};
  // what is already known for this plotter is kept; a stage that is run replaces its own part of it
  const res = known ? JSON.parse(JSON.stringify(known)) : {axes: [{}, {}], mapped: false};
  res.when = new Date().toISOString().slice(0, 10);
  const start = Math.min(before.startSpeed, SC.gentleStart);
  const ref = (axes, lost) => run("Speed test: reference", refLines(st0, axes, lost));
  // Run one stage until it ends by itself or by It stalled. "Restart this step" begins it again: the pen's place is still known then (nothing stalled), so a short push is enough.
  const stageRun = async (axes, fn) => { for (;;) { try { return await fn(); } catch (e) { if (!(e instanceof Again)) throw e; toast("Starting this step again."); await ref(axes, false); } } };
  const topSpeed = a => stageRun([a], async () => {
    const cap = Math.min(SC.vCap, 0.95 * reach(g[a].span, SC.gentleAcc, SC.gentleStart)), x = res.axes[a];
    let f0 = from.v[a], hit = -1, coarse;
    for (let tries = 0; tries < 4; tries++) {
      coarse = stairs(Math.min(f0, cap), SC.coarse, cap);
      hit = await watch(`Top speed, ${L[a]}: rough`, `${L[a]} runs its whole travel and back, faster each time.`, speedStair(st0, a, coarse, 0), k => `Step ${k + 1} of ${coarse.length}: ${r1(coarse[k])} mm/s`);
      if (hit !== 0) break;
      f0 /= 2;      // it stalled on the very first step: start much lower
      await ref([a], true);
    }
    if (hit < 0) { x.vOk = coarse[coarse.length - 1]; x.vStall = null; return; }      // never stalled: as fast as this test can go
    await ref([a], true);
    const fine = stairs(coarse[Math.max(0, hit - 2)], SC.fine, Math.min(cap, coarse[hit] * 1.1));
    const hit2 = await watch(`Top speed, ${L[a]}: exact`, "Again from just below, in small steps, with a pause after each step.", speedStair(st0, a, fine, SC.pauseMs), k => `Step ${k + 1} of ${fine.length}: ${r1(fine[k])} mm/s`);
    if (hit2 < 0) { x.vOk = fine[fine.length - 1]; x.vStall = null; }      // it did not stall this time, even a little above the rough answer
    else { x.vStall = fine[hit2]; x.vOk = hit2 > 0 ? fine[hit2 - 1] : fine[0] / SC.fine; await ref([a], true); }
  });
  // the top speed that what is known allows: 80 % of the slower axis' last good step. An axis not measured yet counts as the speed the plotter is set to
  const topNow = () => r1(SC.speedKeep * Math.min(res.axes[0].vOk || before.maxSpeed / SC.speedKeep, res.axes[1].vOk || before.maxSpeed / SC.speedKeep));
  const accNow = () => Math.round(SC.accKeep * Math.min(res.axes[0].aOk || before.accel / SC.accKeep, res.axes[1].aOk || before.accel / SC.accKeep));
  const accel = a => stageRun([a], async () => {
    const x = res.axes[a], top = topNow(), accs = stairs(from.a, SC.accRatio, SC.accCap);
    const hit = await watch(`Acceleration, ${L[a]}`, `${L[a]} makes short strokes at ${top} mm/s, starting and stopping harder at each step, with a pause after each.`, accelStair(st0, a, accs, top, start), k => `Step ${k + 1} of ${accs.length}: ${Math.round(accs[k])} mm/s²`);
    if (hit < 0) { x.aOk = accs[accs.length - 1]; x.aStall = null; }
    else { x.aStall = accs[hit]; x.aOk = hit > 0 ? accs[hit - 1] : accs[0] / SC.accRatio; await ref([a], true); }
  });
  const check = () => stageRun([0, 1], async () => {
    let top = res.maxSpeed || topNow(), acc = res.accel || accNow();
    for (let tries = 0; tries < 4; tries++) {
      const hit = await watch("Check: both axes together", `Corner to corner and round the edge, twice, at ${top} mm/s and ${acc} mm/s².`, checkLines(st0, top, acc, start), () => "Running");
      if (hit < 0) break;
      top = r1(top * 0.9); acc = Math.round(acc * 0.8);      // together they need more than apart: back off and try again
      await ref([0, 1], true);
    }
    Object.assign(res, {maxSpeed: top, accel: acc});
  });
  const railMap = (a, base) => stageRun([a], async () => {
    const x = res.axes[a], top = res.maxSpeed || before.maxSpeed, acc = res.accel || before.accel;
    const speeds = SC.zoneUp.map(u => r1(Math.min(base * u, 0.95 * reach(SC.zone, acc, start))));
    x.zones = [];
    for (const z of zonesOf(g[a].span)) {
      const hit = await watch(`Rail map, ${L[a]}: ${Math.round(z[0])} to ${Math.round(z[1])} mm from home`, "Short strokes inside this zone, faster at each step.", zoneStair(st0, a, z, speeds, Math.min(top, speeds[0]), acc, start), k => `Step ${k + 1} of ${speeds.length}: ${speeds[k]} mm/s`);
      x.zones.push({from: z[0], to: z[1], vStall: hit < 0 ? null : speeds[hit], upTo: speeds[speeds.length - 1]});
      if (hit >= 0) await ref([a], true);
    }
    res.mapped = true;
  });
  let saved = false;
  if (!(await freshIdle())) return toast("The plotter is still busy. Try again when it has stopped.", "err");
  try {
    if (before.softLimits) await api.saveSettings({softLimits: 0});      // the trip to the stops goes outside the drawing area
    toast("Finding the stops at the home corner.");
    await ref([0, 1], false);      // the pen's place is known here: a short push is enough
    const all = stage === "all";
    if (all || stage === "vx") await topSpeed(0);
    if (all || stage === "vy") await topSpeed(1);
    if (all || stage === "vx" || stage === "vy") { res.maxSpeed = topNow(); if (!all) res.accel = res.accel || before.accel; }
    if (all || stage === "ax") await accel(0);
    if (all || stage === "ay") await accel(1);
    if (all || stage === "ax" || stage === "ay") res.accel = accNow();
    if (all || stage === "check") await check();
    if (all) {
      const map = await dialog({title: "Top speed and acceleration found", body: [
        h("p", {text: `Top speed ${res.maxSpeed} mm/s, acceleration ${res.accel} mm/s². These leave a margin below where it stalled.`}),
        h("p", {text: "The rail map tests each axis in short zones, pushing each one past the safe speed, to find tight places in the racks. It takes about ten minutes more."})],
        buttons: [{label: "Skip the map", value: false, kind: "ghost"}, {label: "Map the rails", value: true, kind: "primary"}]});
      if (map) { await railMap(0, res.axes[0].vOk); await railMap(1, res.axes[1].vOk); }
    }
    if (stage === "mx") await railMap(0, from.z);
    if (stage === "my") await railMap(1, from.z);
    // ---- leave the pen at home; keep what was found; save the speeds (after a single stage, only if wanted) ----
    await ref([0, 1], false);
    await run("Speed test: home", [`G92 X${g[0].home} Y${g[1].home}`]);      // a few mm clear of the stops, as home should be
    prefs.set(calKey(), res);
    const top = res.maxSpeed || before.maxSpeed, acc = res.accel || before.accel, changes = stage !== "mx" && stage !== "my" && (top !== before.maxSpeed || acc !== before.accel);
    const pic = h("div", {class: "sccalbox"});
    pic.innerHTML = speedCalChart(res);
    const keep = all ? true : !changes ? false : await dialog({title: "Stage finished", body: [pic, h("p", {text: speedCalSummary(res)}),
      h("p", {text: `Save top speed ${top} mm/s and acceleration ${acc} mm/s² to the plotter? (They are ${before.maxSpeed} and ${before.accel} now.)`})],
      buttons: [{label: "Do not save", value: false, kind: "ghost"}, {label: "Save", value: true, kind: "primary"}]});
    S.settings = await api.saveSettings(keep ? {maxSpeed: top, drawSpeed: Math.min(before.drawSpeed, top), accel: acc, startSpeed: Math.min(before.startSpeed, r1(top / 2)), softLimits: before.softLimits} : before);
    saved = true;
    await loadSettings();
    if (all || !changes) await dialog({title: all ? "Speed calibration saved" : "Stage finished", body: [pic, h("p", {text: speedCalSummary(res)}),
      h("p", {text: "Home is now where the pen stands: 3 mm clear of the stops at the home corner. If your home was somewhere else, set it again."})],
      buttons: [{label: "Done", value: true, kind: "primary"}]});
    else toast(keep ? "Saved. Home is 3 mm clear of the stops at the home corner." : "Not saved. Home is 3 mm clear of the stops at the home corner.", "ok");
  } catch (e) {
    if ($("dlg").open) $("dlg").close();
    await idle();
    if (!saved) { try { S.settings = await api.saveSettings(before); } catch (e2) { /* leave it */ } }
    toast(e instanceof Quit ? "Speed calibration given up. The speeds are as they were. Set home again before drawing." : e.message, "err");
  }
}
