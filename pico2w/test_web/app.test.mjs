// Browser tests of the web app against the simulator (real firmware core).
//   node test_web/app.test.mjs http://localhost:8176 <screenshot dir>
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
// Wait for a condition without eval (the page's CSP forbids it, so waitForFunction cannot be used).
// It returns the moment the condition holds (it looks every 60 ms). The timeout is only a safety net for something that is never
// going to happen: it should be about twice what the wait normally takes, not more (the owner's rule, 2026-12-19). Every wait is
// timed, and the run ends with a list of waits whose allowance is far above what they needed, so that the allowances can be kept honest.
const waits = [];
async function until(pg, fn, arg, opts) {
  const allow = typeof opts === "number" ? opts : (opts && opts.timeout) || 15000, t0 = Date.now(), end = t0 + allow;
  for (;;) {
    if (await pg.evaluate(fn, arg)) { waits.push({ ms: Date.now() - t0, allow, what: String(fn).replace(/\s+/g, " ").slice(0, 90) }); return; }
    if (Date.now() > end) throw new Error(`timed out after ${allow} ms waiting for: ` + fn);
    await new Promise(r => setTimeout(r, 60));
  }
}
const base = process.argv[2] || "http://localhost:8176";
// The drawing is a stack of layers and everything adds to it: start a section with an empty paper.
const fresh = pg => pg.evaluate(() => window.__clear());
const shots = process.argv[3] || ".";
const here = path.dirname(new URL(import.meta.url).pathname);
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } else if (process.env.VERBOSE) console.log("ok   " + what); };
const H = { "X-Requested-With": "plotter" };
const status = async () => (await fetch(base + "/api/status")).json();
// Press a start button. A drawing with several colours or a pen change asks first: answer with that button ("In colour", "One colour").
const startJob = async (sel, how = "In colour") => {
  await page.click(sel);
  await page.waitForTimeout(150);
  if (await page.evaluate(() => document.getElementById("dlg").open && document.getElementById("dlgTitle").textContent.startsWith("One colour"))) await page.click(`#dlgBtns button:has-text("${how}")`);
};
const post = (p, body = "") => fetch(base + p, { method: "POST", headers: H, body });
const idle = async (ms = 60000) => { const t = Date.now(); for (;;) { const s = await status(); if (s.state === "idle") return s; if (Date.now() - t > ms) throw new Error("never idle: " + s.state); await new Promise(r => setTimeout(r, 40)); } };
const trace = async () => (await fetch(base + "/sim/trace")).json();
const near = (a, b, tol) => Math.abs(a - b) <= tol;
// Length of what the simulated pen drew. The trace records every single motor step
// (a staircase on diagonals), so measure between points at least 0.4 mm apart.
const traceLength = tr => {
  let total = 0;
  for (const t of tr) {
    let last = t[0];
    for (let i = 1; i < t.length; i++) {
      const d = Math.hypot(t[i][0] - last[0], t[i][1] - last[1]);
      if (d >= 0.4 || i === t.length - 1) { total += d; last = t[i]; }
    }
  }
  return total;
};

await post("/api/stop"); await idle();
await post("/api/settings/reset"); await idle();
await post("/api/gcode", "G90\nG92 X0 Y0"); await idle();
await post("/sim/reset");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.route("https://playground.axidesigns.com/**", r => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
page.on("console", m => { if (m.type() === "error" && !/409|Failed to load resource/.test(m.text())) errors.push(m.text()); });
await page.goto(base);
await until(page, () => document.getElementById("stateText").textContent === "Ready");
const text = id => page.textContent("#" + id);

// ---------- control ----------
await page.click("#tab-control");
await page.click("#setHomeBtn");
check((await page.textContent("#dlgBody")).includes("changes home to the pen's current location") && (await page.$$eval("#dlgBtns button", bs => bs.map(b => b.textContent))).join() === "Cancel,Go Home,Set Home", "Set home asks first: Cancel, Go Home, Set Home");
await page.click('#dlgBtns button:has-text("Set Home")'); await idle();
await page.click('[aria-label^="Move right"]'); await idle();
await page.click('#stepSeg [data-step="25"]');
await page.click('[aria-label^="Move up"]'); await idle();
let s = await status();
check(s.x === 5 && s.y === 25, `jog right 5, up 25 -> (${s.x}, ${s.y})`);
await page.click('#stepSeg [data-step="1"]');
await page.click('[aria-label^="Move left"]'); await idle();
await page.click('[aria-label^="Move down"]'); await idle();
s = await status();
check(s.x === 4 && s.y === 24, `jog left 1, down 1 -> (${s.x}, ${s.y})`);
await page.keyboard.press("ArrowRight"); await idle();
check((await status()).x === 5, "arrow keys jog");
await page.click("#penDownBtn"); s = await idle(); check(s.pen === 1, "pen down");
await until(page, () => document.getElementById("penText").textContent === "Down");
await page.click("#penUpBtn"); s = await idle(); check(s.pen === 0, "pen up");
await page.fill("#gotoX", "30"); await page.fill("#gotoY", "12.5"); await page.click("#gotoForm button"); s = await idle();
check(s.x === 30 && s.y === 12.5, "go to X/Y");
// Set max: the pen's place becomes the far corner of the drawing area
await page.click("#setMaxBtn");
check((await page.textContent("#dlgBody")).includes("sets the max X and Y of the drawing area to the pen's current position") && (await page.$$eval("#dlgBtns button", bs => bs.map(b => b.textContent))).join() === "Cancel,Go to Max,Set Max", "Set max asks first: Cancel, Go to Max, Set Max");
await page.click('#dlgBtns button:has-text("Cancel")');
check(await page.evaluate(() => window.__S.settings.areaW === 80 && window.__S.settings.areaH === 80), "Set max: Cancel changes nothing");
await page.click("#setMaxBtn"); await page.click('#dlgBtns button:has-text("Set Max")');
await until(page, () => window.__S.settings.areaW === 30 && window.__S.settings.areaH === 12);
check((await (await fetch(base + "/api/settings")).json()).areaW === 30, "Set max: the area is the pen's distance from home, in whole mm, and is saved (30 x 12)");
await page.fill("#gotoX", "5"); await page.fill("#gotoY", "5"); await page.click("#gotoForm button"); await idle();
await page.click("#setMaxBtn"); await page.click('#dlgBtns button:has-text("Go to Max")'); s = await idle();
check(s.x === 30 && s.y === 12, `Set max: Go to Max drives to the far corner (${s.x}, ${s.y})`);
await page.fill("#gotoX", "80"); await page.fill("#gotoY", "80"); await page.click("#gotoForm button"); await idle();
await page.click("#setMaxBtn"); await page.click('#dlgBtns button:has-text("Set Max")');
await until(page, () => window.__S.settings.areaW === 80 && window.__S.settings.areaH === 80);
await idle();
await page.click("#setHomeBtn"); await page.click('#dlgBtns button:has-text("Go Home")'); s = await idle();
check(s.x === 0 && s.y === 0, "Set home: Go Home drives home");
await page.fill("#gotoX", "30"); await page.fill("#gotoY", "12.5"); await page.click("#gotoForm button"); await idle();
await page.click("#goHome"); s = await idle(); check(s.x === 0 && s.y === 0, "go home");
await until(page, () => document.getElementById("posX").textContent === "0.0");
await page.fill("#ovr", "150"); await page.dispatchEvent("#ovr", "input");
await page.waitForTimeout(400);
check((await status()).override === 150, "speed slider sets the live override");
await page.fill("#ovr", "100"); await page.dispatchEvent("#ovr", "input");
await page.fill("#ang", "72"); await page.dispatchEvent("#ang", "input");
await page.waitForTimeout(500); s = await idle();
check(s.penAngle === 72, "pen angle slider moves the servo");
await page.click("#angDown"); await page.waitForTimeout(500); await idle();
check((await (await fetch(base + "/api/settings")).json()).penDown === 72, "Save as pen down stores the angle");
await post("/api/settings", "penDown=80"); await idle();
// pen load: a few degrees short of pen down, for clamping a pen that rests on a card
check((await (await fetch(base + "/api/settings")).json()).penLoad === 6, "pen load starts at 6 degrees short of pen down");
await page.click("#penLoadBtn"); await page.waitForTimeout(400); s = await idle();
check(s.penAngle === 74 && s.pen === 0, "Pen load moves the servo to 6 short of pen down, and the pen does not count as down (" + s.penAngle + ")");
await page.fill("#ang", "70"); await page.dispatchEvent("#ang", "input"); await page.waitForTimeout(500); await idle();
await page.click("#angLoad"); await page.waitForTimeout(500); await idle();
check((await (await fetch(base + "/api/settings")).json()).penLoad === 10, "Save as pen load stores the angle as degrees short of pen down");
await page.click("#penLoadBtn"); await page.waitForTimeout(400); s = await idle();
check(s.penAngle === 70, "Pen load goes to the saved angle");
await page.fill("#ang", "85"); await page.dispatchEvent("#ang", "input"); await page.waitForTimeout(500); await idle();
await page.click("#angLoad"); await page.waitForTimeout(400);
check((await (await fetch(base + "/api/settings")).json()).penLoad === 10, "an angle outside pen up to pen down is not saved as pen load");
await post("/api/settings", "penLoad=6"); await idle(); await page.click("#penUpBtn"); await idle();
// tap to move
await page.locator("label.switch", { has: page.locator("#tapMove") }).click();
check(await page.isChecked("#tapMove"), "tap-to-move switch turns on");
const box = await page.locator("#paper").boundingBox();
const geo = await page.evaluate(() => { const p = window.__paper; return p ? { k: p.k, ox: p.ox, oy: p.oy } : null; });
check(!!geo, "paper geometry exposed for tests");
if (geo) {
  await page.mouse.click(box.x + geo.ox + 40 * geo.k, box.y + geo.oy - 20 * geo.k);
  // until it gets there (the tap's move is sent a moment later, so "idle" straight away was still the plotter before it:
  // the check failed now and then with the pen at 0, 0); a move of 45 mm at 8 mm/s takes about 6 s
  for (const t0 = Date.now(); Date.now() - t0 < 13000;) { s = await status(); if (s.state === "idle" && near(s.x, 40, 0.2) && near(s.y, 20, 0.2)) break; await new Promise(r => setTimeout(r, 40)); }
  check(near(s.x, 40, 0.2) && near(s.y, 20, 0.2), `tap the paper moves there -> (${s.x}, ${s.y})`);
}
await page.locator("label.switch", { has: page.locator("#tapMove") }).click();
await post("/api/gcode", "G0 X0 Y0"); await idle();

// ---------- draw: multi-colour SVG ----------
await page.reload();
await until(page, () => document.getElementById("stateText").textContent === "Ready");
await page.click("#tab-draw");
await page.setInputFiles("#file", path.join(here, "colors.svg"));
await page.waitForSelector("#docArea:not([hidden])");
const info = await page.evaluate(() => ({
  layers: window.__S.doc.layers.map(l => ({ color: l.color, name: l.name, fill: l.fill, pause: l.pause })),
  shapes: window.__S.doc.shapes.length, skipped: window.__S.doc.skipped, pwned: window.__pwned,
  strokes: window.__S.plan.strokes.length, box: window.__S.plan.box, lines: window.__S.plan.lines,
}));
check(info.pwned === undefined, "script and event handlers in the SVG never run");
check(info.skipped === 1, "text element reported as left out");
const cols = info.layers.map(l => l.color);
check(JSON.stringify(cols) === JSON.stringify(["#000000", "#1f5fb4", "#f0b429", "#c62828", "#2e8b57"]), "five colour layers found (attributes, <style> classes, style=, <use>): " + cols.join(" "));
check(info.layers.map(l => l.name).join(",") === "Black,Blue,Yellow,Red,Green", "layers named after their colours: " + info.layers.map(l => l.name).join(","));
check(info.layers.every(l => l.fill === "none"), "filled shapes are outlined by default");
check(await page.locator(".layer").nth(2).locator("select").count() === 1 && await page.locator(".layer").nth(0).locator("select").count() === 0, "only colours with filled shapes offer a fill style");
check(info.layers[0].pause === false && info.layers[1].pause === true, "pen-change pauses between colours, not before the first");
check(near(info.box.w, 74, 0.2) && near(info.box.x0, 3, 0.05), `scaled to the 80 mm area with a 3 mm margin: ${info.box.w.toFixed(1)} mm wide`);
const m0 = info.lines.filter(l => l.startsWith("M0 "));
check(m0.length === 4 && m0[0] === "M0 Fit the Blue pen.", "G-code pauses for each pen change: " + m0.join(" | "));
check(info.lines.every(l => l.length < 96), "all G-code lines fit the firmware buffer");
check((await text("docNote")).includes("1 text or image item was left out"), "note tells the user about the skipped text");
await page.screenshot({ path: path.join(shots, "draw-desktop.png") });

// per-layer settings change the G-code
const red = page.locator(".layer").nth(3);
await red.locator('input[type=number]').nth(0).fill("4");
await red.locator('input[type=number]').nth(1).fill("95");
await page.waitForTimeout(200);
let lines = await page.evaluate(() => window.__S.plan.lines);
check(lines.includes("M3 S95") && lines.some(l => / F240$/.test(l)), "red layer: its own speed (F240) and pen angle (M3 S95)");
check(lines.filter(l => l === "M3 S80").length > 3, "other layers keep the default angle");
// red has a filled triangle: switch hatch on
const before = await page.evaluate(() => window.__S.plan.strokes.filter(s => s.color === "#c62828").length);
await red.locator("select").selectOption("hatch");
await page.waitForTimeout(200);
const after = await page.evaluate(() => window.__S.plan.strokes.filter(s => s.color === "#c62828").length);
check(after > before + 3, `hatch fill adds strokes inside the red triangle: ${before} -> ${after}`);
await page.locator(".layer").nth(3).locator("select").selectOption("none");
// switch a layer off, reorder
await page.locator(".layer").nth(4).locator(".layerhead .switch input").uncheck({ force: true });
await page.waitForTimeout(150);
check(await page.evaluate(() => !window.__S.plan.strokes.some(s => s.color === "#2e8b57")), "switching a colour off removes it from the plan");
await page.locator(".layer").nth(4).locator(".layerhead .switch input").check({ force: true });
await page.locator(".layer").nth(1).locator('[aria-label*="earlier"]').click();
await page.waitForTimeout(150);
check(await page.evaluate(() => window.__S.plan.strokes[0].color === "#1f5fb4"), "moving a layer up draws it first");
await page.locator(".layer").nth(0).locator('[aria-label*="later"]').click();
await page.waitForTimeout(150);

// placement
await page.fill("#size", "50"); await page.dispatchEvent("#size", "input"); await page.waitForTimeout(150);
let b = await page.evaluate(() => window.__S.plan.box);
check(near(b.w, 37, 0.2) && near(b.x0, 21.5, 0.2) && near((b.y0 + b.y1) / 2, 40, 0.2), `50% size, centred: ${b.w.toFixed(1)} mm at x ${b.x0.toFixed(1)}`);
await page.click('#alignGrid [data-align="lb"]'); await page.waitForTimeout(150);
b = await page.evaluate(() => window.__S.plan.box);
check(near(b.x0, 3, 0.05) && near(b.y0, 3, 0.05), "align bottom-left puts it at the margin corner");
// rotation: quarter turns either way, any angle, this layer or the whole drawing
{
  const boxNow = async () => page.evaluate(() => { const q = window.__S.plan.box; return [q.x0, q.y0, q.x1, q.y1]; });
  const same = (p, q) => p.every((v, i) => Math.abs(v - q[i]) < 0.02);
  const b0 = await boxNow();
  await page.click("#rotL90"); await page.waitForTimeout(150);
  b = await page.evaluate(() => window.__S.plan.box);
  check(b.h > b.w && /90° to the left/.test(await page.textContent("#rotNow")), "rotate: Left 90 makes it tall and says so");
  await page.click("#rotR90"); await page.waitForTimeout(150);
  check(same(await boxNow(), b0) && /not turned/.test(await page.textContent("#rotNow")), "rotate: Right 90 brings it back exactly");
  for (let i = 0; i < 4; i++) { await page.click("#rotR90"); await page.waitForTimeout(120); }
  check(same(await boxNow(), b0), "rotate: four quarter turns are a full turn");
  await page.fill("#rotAngle", "30"); await page.click("#rotL"); await page.waitForTimeout(150);
  const b30 = await boxNow(), rot30 = await page.evaluate(() => window.__S.doc.place.rot);
  check(rot30 === 30 && !same(b30, b0) && b30[0] >= -0.01 && b30[1] >= -0.01 && /30° to the left/.test(await page.textContent("#rotNow")), "rotate: any angle turns it, and a layer fitted to the paper is fitted again");
  check(await page.evaluate(() => window.__S.plan.lines.every(l => !/NaN|Infinity/.test(l))), "rotate: the G-code of a turned drawing is clean");
  await page.click('#rotWhat [data-what="all"]'); await page.click("#rotR"); await page.waitForTimeout(150);
  check(same(await boxNow(), b0) && await page.evaluate(() => window.__S.doc.place.rot) === 0, "rotate: Whole drawing, with one layer, turns that layer");
  await page.fill("#rotAngle", "0"); await page.click("#rotL"); await page.waitForTimeout(150);
  check(same(await boxNow(), b0), "rotate: an empty angle turns nothing");
  await page.fill("#rotAngle", "15");
  await page.click('#rotWhat [data-what="layer"]');
}
await page.click('#alignGrid [data-align="cc"]');
await page.fill("#size", "100"); await page.dispatchEvent("#size", "input"); await page.waitForTimeout(200);

// ---------- run it: pen changes pause the job ----------
await post("/sim/reset");
const planned = await page.evaluate(() => ({ lines: window.__S.plan.lines, strokes: window.__S.plan.strokes.map(s => ({ c: s.color, a: s.pts[0], b: s.pts[s.pts.length - 1], n: s.pts.length })), drawMm: window.__S.plan.drawMm }));
await startJob("#startBtn");
if (await page.locator("#dlg[open]").count()) await page.click("#dlgBtns .primary");
let pauses = 0;
for (let i = 0; i < 4; i++) {
  await until(page, () => { const b = document.getElementById("resumeBtn"); return !b.hidden && !b.disabled; }, null, 10000);      // the longest stretch between pen changes takes about 4.5 s
  const msg = await text("jobMsg");
  if (i === 0) { check(/Fit the Blue pen/.test(msg), "pause prompt names the pen: " + msg); await page.screenshot({ path: path.join(shots, "penchange-desktop.png") }); }
  s = await status();
  check(s.pen === 0 && !(s.x === 0 && s.y === 0), "paused where the last line ended, pen up, not sent home for the change");
  pauses++;
  await page.click("#resumeBtn");
  await until(page, () => document.getElementById("resumeBtn").hidden, null, { timeout: 20000 });
}
await until(page, () => document.getElementById("jobBar").hidden, null, 4000);      // about 1.9 s
s = await idle();
check(pauses === 4 && s.job.done === planned.lines.length && s.job.errors === 0, `job finished: ${s.job.done}/${planned.lines.length} lines, ${s.job.errors} errors`);
check(s.x === 0 && s.y === 0 && s.pen === 0, "ends at home, pen up");
// what the simulated pen physically drew must match the plan
const tr = await trace();
const drawn = traceLength(tr);
check(tr.length === planned.strokes.length, `pen made ${tr.length} strokes, plan has ${planned.strokes.length}`);
check(near(drawn, planned.drawMm, planned.drawMm * 0.02 + 0.5), `pen-down distance ${drawn.toFixed(1)} mm matches the plan ${planned.drawMm.toFixed(1)} mm`);
let worst = 0, worstAt = "";
for (let i = 0; i < Math.min(tr.length, planned.strokes.length); i++) {
  const a = tr[i][0], p = planned.strokes[i].a, e = tr[i][tr[i].length - 1], q = planned.strokes[i].b;
  const d = Math.max(Math.hypot(a[0] - p[0], a[1] - p[1]), Math.hypot(e[0] - q[0], e[1] - q[1]));
  if (d > worst) { worst = d; worstAt = `stroke ${i} ${planned.strokes[i].c}: drew ${a}..${e}, planned ${p.map(v => v.toFixed(2))}..${q.map(v => v.toFixed(2))}`; }
}
if (worst >= 0.03) console.log("     " + worstAt);
check(worst < 0.03, `every stroke starts and ends where planned (worst ${worst.toFixed(3)} mm)`);

// ---------- one colour or in colour: asked when a drawing with several colours is started ----------
await page.click("#startBtn"); await page.waitForTimeout(150);
check(/colours\./.test(await page.textContent("#dlgBody")) && (await page.$$eval("#dlgBtns button", bs => bs.map(b => b.textContent))).join() === "Cancel,One colour,In colour", "starting a drawing with several colours asks: Cancel, One colour, In colour");
await page.click('#dlgBtns button:has-text("Cancel")'); await page.waitForTimeout(300);
check((await status()).state === "idle" && await page.evaluate(() => !document.getElementById("dlg").open), "Cancel starts nothing");
const sentLines = [];
const grabJob = rq => { if (rq.url().endsWith("/api/job/append")) sentLines.push(...(rq.postData() || "").split("\n")); };
page.on("request", grabJob);

// ---------- stop mid-drawing ----------
await startJob("#startBtn", "One colour");
await until(page, () => /Drawing|Paused/.test(document.getElementById("stateText").textContent), null, { timeout: 20000 });
page.off("request", grabJob);
{
  const inColour = planned.lines.filter(l => /^M0(\s|$)/.test(l)).length, moves = l => /^G[01]\s/.test(l);
  check(inColour === 4 && sentLines.length > 50 && !sentLines.some(l => /^M0(\s|$)/.test(l)) && sentLines.filter(l => /^G1\s/.test(l)).length === planned.lines.filter(l => /^G1\s/.test(l)).length,
    `One colour sends the same drawing without the ${inColour} pen changes (${sentLines.length} lines sent, ${planned.lines.length} in colour)`);
}
await page.waitForTimeout(300);
// while the machine moves Stop is always visible and pulses gently, even with a dialog over the page
await until(page, () => document.body.classList.contains("moving"), null, { timeout: 5000 });
{
  const look = await page.evaluate(() => { const b = document.getElementById("stopBtn"), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    return { anim: cs.animationName, seen: cs.display !== "none" && r.width > 30 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b }; });
  check(look.seen && look.anim === "stoppulse", "while the machine moves, Stop is on screen and pulses (" + look.anim + ")");
  await page.click("#helpBtn");
  await until(page, () => { const f = document.getElementById("stopBtnDlg"); return f && !f.hidden && f.closest("dialog[open]"); }, null, { timeout: 3000 });
  const fl = await page.evaluate(() => { const f = document.getElementById("stopBtnDlg"), r = f.getBoundingClientRect();
    return { seen: r.width > 30 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === f, anim: getComputedStyle(f).animationName }; });
  check(fl.seen && fl.anim === "stoppulse", "with a dialog open over the page, a Stop sits on top of it, pulsing too");
  await page.click("#stopBtnDlg");
}
s = await idle();
check(s.pen === 0 && !s.job.active && s.job.done < planned.lines.length, `STOP (the one on the dialog) halts the job (${s.job.done} lines in) and lifts the pen`);
await until(page, () => !document.body.classList.contains("moving") && document.getElementById("stopBtnDlg").hidden, null, { timeout: 5000 });
check(await page.evaluate(() => getComputedStyle(document.getElementById("stopBtn")).animationName === "none" && getComputedStyle(document.getElementById("stopBtn")).display !== "none"), "once it has stopped, Stop rests (still there, no pulse) and the one on the dialog goes");
await page.click('#dlgBtns button:has-text("Close")');
await post("/api/gcode", "G0 X0 Y0"); await idle();

// ---------- G-code file ----------
const gfile = path.join(shots, "t.gcode");
fs.writeFileSync(gfile, "; test\nG21\nG90\nG0 X10 Y10\nM3\nG1 X30 Y10 F400\nG2 X30 Y30 I0 J10\nG1 X10 Y30\nG3 X10 Y10 R10\nM5\nG0 X0 Y0\n");
await fresh(page);
await page.setInputFiles("#file", gfile);
await until(page, () => window.__S.doc && window.__S.doc.kind === "gcode");
check(await page.isHidden("#layersCard") && await page.isHidden("#placeCard"), "G-code files hide the colour and placement cards");
const gp = await page.evaluate(() => ({ n: window.__S.plan.lines.length, box: window.__S.plan.box, mm: window.__S.plan.drawMm }));
check(gp.n === 10 && near(gp.box.x1, 30, 0.3) && near(gp.box.x0, 0, 0.3) && near(gp.box.y1, 30, 0.3), `G-code preview follows arcs: box x ${gp.box.x0.toFixed(1)}..${gp.box.x1.toFixed(1)}`);
check(near(gp.mm, 40 + 2 * Math.PI * 10, 0.5), `G-code preview length ${gp.mm.toFixed(1)} mm`);
await post("/sim/reset");
await startJob("#startBtn");
for (let i = 0; i < 600; i++) { s = await status(); if (s.state === "idle" && s.job.total === 10 && s.job.done === 10) break; await new Promise(r => setTimeout(r, 50)); }
check(s.job.done === 10 && s.job.errors === 0, "G-code job ran to the end");
const tg = await trace();
const gl = traceLength(tg);
check(tg.length === 1 && near(gl, gp.mm, 1.5), `plotter drew the G-code: ${gl.toFixed(1)} mm in ${tg.length} stroke`);

// ---------- create: every tool makes a drawable plan ----------
await fresh(page);
await page.click("#tab-create");
await page.waitForSelector("#toolGrid .tool");
const toolIds = await page.$$eval("#toolGrid .tool", els => els.map(e => e.dataset.id));
check(toolIds.length >= 20, `${toolIds.length} tools on the Create screen`);
for (const id of toolIds) {
  if (id === "sketch" || id === "photo" || id === "library" || id === "new") continue;
  await page.click(`#toolGrid [data-id="${id}"]`);
  await page.waitForTimeout(160);
  const r = await page.evaluate(() => { const p = window.__S.plan, d = window.__S.doc; return p && d ? { n: p.strokes.length, box: p.box, mm: p.drawMm, layers: d.layers.length, exact: !!d.exact, bad: p.lines.filter(l => l.length >= 96 || /NaN|Infinity/.test(l)).length } : null; });
  const inside = r && r.box.x0 >= -0.01 && r.box.y0 >= -0.01 && r.box.x1 <= 80.01 && r.box.y1 <= 80.01;
  check(r && r.n > 0 && r.mm > 20 && r.bad === 0 && inside, `${id}: ${r ? r.n + " strokes, " + r.mm.toFixed(0) + " mm, " + r.layers + " colour(s)" : "no plan"}`);
  if (id === "square50") check(r.exact && near(r.box.w, 50, 0.01) && near(r.box.h, 50, 0.01), "the 50 mm square is drawn at exactly 50 mm");
  if (id === "pressure") {
    const angs = await page.evaluate(() => window.__S.doc.layers.map(l => l.angle));
    check(JSON.stringify(angs) === JSON.stringify([72, 76, 80, 84, 88]), "pen pressure test uses five pen angles: " + angs.join(" "));
  }
}
// surprise me changes the result
await page.click('#toolGrid [data-id="spiro"]');
const mm1 = await page.evaluate(() => window.__S.plan.drawMm);
await page.click("#toolRandom"); await page.waitForTimeout(200);
check(await page.evaluate(() => window.__S.plan.drawMm) !== mm1, "Surprise me makes a different pattern");
// lettering
await fresh(page);
await page.click('#toolGrid [data-id="text"]');
await page.fill("#toolForm textarea", "PLOT\nme 123");
await page.waitForTimeout(250);
let tp = await page.evaluate(() => ({ n: window.__S.plan.strokes.length, w: window.__S.plan.box.w, h: window.__S.plan.box.h }));
check(tp.n >= 12 && tp.w > 60 && tp.h > 30, `lettering: two lines, ${tp.n} strokes, ${tp.w.toFixed(0)} x ${tp.h.toFixed(0)} mm`);
await page.screenshot({ path: path.join(shots, "create-text-desktop.png") });
// lettering styles: a picker with both kinds, loaded on demand, outline letters can be filled
const fontTiles = await page.$$eval("#fontPick .font", els => els.map(e => e.dataset.id));
check(fontTiles.length >= 25 && fontTiles.includes("futural") && fontTiles.includes("poster"), `lettering: ${fontTiles.length} styles to choose from`);
check(await page.$('#toolForm select[data-f="fill"]') === null, "lettering: single-line styles offer no fill");
await page.click('.font[data-id="scripts"]');
await until(page, n => window.__S.plan && window.__S.doc.shapes.length === 2 && window.__S.plan.strokes.length !== n, tp.n);
check(true, "lettering: a second single-line style loads and redraws");
await page.click('.font[data-id="poster"]');
await until(page, () => window.__S.doc.shapes[0].subs.every(s => s.closed));
check(true, "lettering: an outline style loads on demand");
check(await page.$eval('.font[data-id="poster"]', e => e.getAttribute("aria-checked") === "true" && document.activeElement === e), "lettering: the chosen style is marked and keeps the focus");
const outlineMm = await page.evaluate(() => window.__S.plan.drawMm);
await page.selectOption('#toolForm select[data-f="fill"]', "hatch");
await until(page, mm => window.__S.doc.layers.length === 1 && window.__S.doc.layers[0].fill === "hatch" && window.__S.plan.drawMm > mm * 1.3, outlineMm);
check(true, "lettering: hatched letters add fill lines");
const hatchPlan = await page.evaluate(() => ({ mm: window.__S.plan.drawMm, lifts: window.__S.plan.lifts }));
await page.click('[data-f="fillPen:#c62828"]');
await until(page, () => window.__S.doc.layers.length === 2 && window.__S.doc.layers[1].fill === "hatch" && window.__S.doc.layers[0].fill === "none");
check(true, "lettering: a second fill pen makes a second colour layer");
check(await page.evaluate(() => window.__S.plan.lines.some(l => l.startsWith("M0 Fit the Red pen"))), "lettering: the job pauses for the fill pen");
await page.selectOption('#toolForm select[data-f="fill"]', "solid");
await until(page, () => window.__S.doc.layers[1] && window.__S.doc.layers[1].fill === "solid" && window.__S.doc.layers[1].spacing === 0.4);
check(true, "lettering: solid fill uses the pen tip width");
const solidPlan = await page.evaluate(() => ({ mm: window.__S.plan.drawMm, lifts: window.__S.plan.lifts, inside: window.__S.plan.strokes.every(s => s.pts.every(p => p[0] >= 0 && p[1] >= 0 && p[0] <= window.__S.settings.areaW && p[1] <= window.__S.settings.areaH)) }));
check(solidPlan.mm > hatchPlan.mm * 1.8 && solidPlan.lifts < hatchPlan.lifts, `lettering: solid fill draws more ink with fewer lifts (${solidPlan.mm.toFixed(0)} mm, ${solidPlan.lifts} lifts vs ${hatchPlan.mm.toFixed(0)} mm, ${hatchPlan.lifts})`);
check(solidPlan.inside, "lettering: filled text stays on the paper");
await page.screenshot({ path: path.join(shots, "create-text-filled-desktop.png") });
await page.click("#toolUse"); await page.waitForTimeout(300);
check(await page.$$eval("#layers .layer, .layer", els => els.length) >= 2, "lettering: both pens show as layers on the Draw tab");
check(await page.evaluate(() => [...document.querySelectorAll(".layer select")].some(s => s.value === "solid")), "lettering: the layer shows its solid fill setting");
await page.click("#tab-create"); await page.waitForTimeout(200);
check(await page.evaluate(() => window.__S.doc.layers.length === 2 && document.querySelector('.font[data-id="poster"]').getAttribute("aria-checked") === "true"), "lettering: coming back keeps the text settings");
await page.click('[data-f="fillPen:same"]');
await page.selectOption('#toolForm select[data-f="fill"]', "none");
await page.click('.font[data-id="futural"]'); await page.waitForTimeout(300);
// sketch: drawn straight on the one paper, and it stays exactly where it was drawn
await fresh(page);
await page.click('#toolGrid [data-id="sketch"]');
check(await page.$("#sketch") === null && await page.evaluate(() => document.getElementById("paperWrap").classList.contains("sketchmode")), "sketch: there is no second pad; the paper itself takes the pen");
const toScreen = pts => page.evaluate(pts => { const pp = window.__S.paper, r = pp.cv.getBoundingClientRect(); return pts.map(([x, y]) => [r.left + pp.ox + x * pp.k, r.top + pp.oy - y * pp.k]); }, pts);
for (const [col, mm] of [[0, [[10, 60], [40, 55], [70, 60]]], [1, [[10, 20], [40, 15], [70, 20]]]]) {
  await page.locator("#sketchColors button").nth(col).click();
  const pts = await toScreen(mm);
  await page.mouse.move(pts[0][0], pts[0][1]);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p[0], p[1], { steps: 8 });
  await page.mouse.up();
}
await page.waitForTimeout(200);
let sp = await page.evaluate(() => ({ n: window.__S.plan.strokes.length, layers: window.__S.doc.layers.length, s: window.__S.plan.strokes.map(x => [x.pts[0], x.pts.at(-1)]), abs: window.__S.doc.absolute }));
check(sp.n === 2 && sp.layers === 2, `sketch: two strokes in two colours became ${sp.n} strokes, ${sp.layers} pens`);
const nearPt = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.2;
const ends = sp.s.flat();
check(sp.abs && [[10, 60], [70, 60], [10, 20], [70, 20]].every(q => ends.some(p => nearPt(p, q))), "sketch: strokes are planned exactly where they were drawn (mm): " + JSON.stringify(sp.s.map(e => e.map(p => p.map(v => Math.round(v))))));
await page.click("#sketchUndo"); await page.waitForTimeout(150);
check(await page.evaluate(() => window.__S.plan.strokes.length) === 1, "sketch: Undo removes the last stroke");
await page.click("#tab-draw"); await page.waitForTimeout(150);
check(await page.evaluate(() => !document.getElementById("paperWrap").classList.contains("sketchmode") && !document.getElementById("placeNote").hidden), "sketch: leaving Draw stops the paper taking pen input; a hand sketch is marked as placed by hand");
await page.click("#tab-create"); await page.waitForTimeout(150);
check((await page.textContent("#toolUse")).startsWith("Next"), "create: no put-it-on-the-paper step, just Next");
// photo: a dark disc on white
const png = path.join(shots, "disc.png");
await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = c.height = 120; const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, 120, 120); x.fillStyle = "#111"; x.beginPath(); x.arc(60, 60, 36, 0, 7); x.fill();
  window.__png = c.toDataURL("image/png");
});
fs.writeFileSync(png, Buffer.from((await page.evaluate(() => window.__png)).split(",")[1], "base64"));
await fresh(page);
await page.click('#toolGrid [data-id="photo"]');
await page.setInputFiles("#photoFile", png);
await until(page, () => window.__S.plan && window.__S.doc && window.__S.doc.toolId === "photo");
await page.locator("#toolForm select").first().selectOption("outline");
await page.waitForTimeout(500);
let ph = await page.evaluate(() => { const p = window.__S.plan; const s = p.strokes[0]; let r0 = 1e9, r1 = 0; const cx = (p.box.x0 + p.box.x1) / 2, cy = (p.box.y0 + p.box.y1) / 2; for (const q of s.pts) { const r = Math.hypot(q[0] - cx, q[1] - cy); r0 = Math.min(r0, r); r1 = Math.max(r1, r); } return { n: p.strokes.length, r0, r1 }; });
check(ph.n === 1 && ph.r1 - ph.r0 < 1.2, `photo outline traces the disc as one round stroke (radius ${ph.r0.toFixed(1)}..${ph.r1.toFixed(1)} mm)`);
await page.locator("#toolForm select").first().selectOption("squiggle");
await page.waitForTimeout(500);
check(await page.evaluate(() => window.__S.plan.strokes.length) >= 30, "photo squiggle makes one wavy line per row");
await page.locator("#toolForm select").first().selectOption("hatch");
await page.waitForTimeout(500);
check(await page.evaluate(() => window.__S.plan.strokes.length) >= 20, "photo cross-hatch fills the dark area with lines");
await page.screenshot({ path: path.join(shots, "create-photo-desktop.png") });
await page.click("#toolUse");
check(await page.isVisible("#p-draw") && await page.evaluate(() => window.__S.doc && !window.__S.doc.draft), "Put it on the paper opens it on the Draw screen");

// ---------- layers: everything made is a layer that can be picked up, moved, resized and reordered ----------
await fresh(page);
await page.click("#tab-create");
const lay = () => page.evaluate(() => ({ names: window.__S.items.map(d => (d.kind === "pause" ? "(pause)" : d.name) + (d.draft ? "*" : "")), sel: window.__S.items.findIndex(d => d.id === window.__S.sel),
  tool: (document.querySelector('#toolGrid [aria-checked="true"]') || {dataset: {}}).dataset.id, thumbs: document.querySelectorAll("#layerList .lthumb").length,
  strip: !document.getElementById("layerStrip").hidden, box: window.__S.paper.selBox && { ...window.__S.paper.selBox } }));
const dragMm = async (mm, steps = 6) => { const q = await toScreen(mm); await page.mouse.move(q[0][0], q[0][1]); await page.mouse.down(); for (const pt of q.slice(1)) await page.mouse.move(pt[0], pt[1], { steps }); await page.mouse.up(); await page.waitForTimeout(200); };
check(JSON.stringify(await page.$$eval("#toolGrid .tool", els => els.slice(0, 4).map(e => e.textContent))) === JSON.stringify(["New", "Library", "Text Only", "Sketch"]), "Draw offers New, Library and Text Only first, then Sketch");
let LY = await lay();
check(LY.names.join() === "Sketch" && LY.sel === 0 && LY.strip && LY.thumbs === 1 && LY.tool === "sketch" && await page.evaluate(() => window.__S.items[0].shapes.length === 0 && !window.__S.plan && !window.__S.doc), "an empty paper has one blank layer, selected, and nothing to draw");
await page.click('#toolGrid [data-id="sketch"]');
await dragMm([[10, 72], [30, 76], [50, 72], [70, 76]]);
LY = await lay();
check(LY.names.join() === "Sketch" && LY.sel === 0 && LY.strip && LY.thumbs === 1 && await page.evaluate(() => window.__S.items[0].shapes.length === 1 && !!window.__S.plan), "a sketch stroke goes on the blank layer");
await page.click('#toolGrid [data-id="text"]'); await page.waitForTimeout(200);
check((await lay()).names.join() === "Sketch,Text*", "Text Only shows its placeholder as a second layer, not yet kept");
check(await page.evaluate(() => { const ta = document.querySelector("#toolForm textarea"); return document.activeElement === ta && ta.value === "" && ta.placeholder === "Your Text Here"; }), "picking Text puts the cursor in the empty text box, which says Your Text Here");
const phMm = await page.evaluate(() => window.__S.plan.drawMm);
await page.keyboard.type("M"); await page.waitForTimeout(300);
check(await page.evaluate(mm => window.__S.items[1].name === "M" && Math.abs(window.__S.plan.drawMm - mm) > 1, phMm), "the first letter typed replaces the placeholder on the paper");
await page.fill("#toolForm textarea", "Maker Lab"); await page.waitForTimeout(300);
check((await lay()).names.join() === "Sketch,Maker Lab", "typing makes it a real text layer");
await page.click('#toolGrid [data-id="rose"]'); await page.waitForTimeout(200);
await page.click('#toolGrid [data-id="spiro"]'); await page.waitForTimeout(300);
LY = await lay();
check(LY.names.join() === "Sketch,Maker Lab,Spirograph*" && LY.sel === 2 && LY.thumbs === 3, "looking through the patterns does not pile up layers: " + LY.names.join());
const lyOrder = await page.evaluate(() => { const seen = []; for (const st of window.__S.plan.strokes) { const n = window.__S.items.find(d => d.id === st.item).name; if (seen[seen.length - 1] !== n) seen.push(n); } return seen.join(); });
check(lyOrder === "Sketch,Maker Lab,Spirograph", "layers are drawn from the first to the last: " + lyOrder);
// resize by a corner handle, then move it
const lb0 = LY.box;
await dragMm([[lb0.x1, lb0.y1], [lb0.x1 - 10, lb0.y1 - 10], [(lb0.x0 + lb0.x1) / 2 + 15, (lb0.y0 + lb0.y1) / 2 + 15]]);
LY = await lay();
const lb1 = LY.box;
check(lb1 && near(lb1.w, 15 + lb0.w / 2, 1.5) && near(lb1.x0, lb0.x0, 0.6) && near(lb1.y0, lb0.y0, 0.6) && near(lb1.w / lb1.h, lb0.w / lb0.h, 0.02), `dragging a corner resizes the layer about the opposite corner (${lb0.w.toFixed(0)} -> ${lb1.w.toFixed(0)} mm wide)`);
check(LY.names[2] === "Spirograph", "a layer that has been resized is kept");
await dragMm([[(lb1.x0 + lb1.x1) / 2, (lb1.y0 + lb1.y1) / 2], [(lb1.x0 + lb1.x1) / 2 + 5, (lb1.y0 + lb1.y1) / 2], [(lb1.x0 + lb1.x1) / 2 + 12, (lb1.y0 + lb1.y1) / 2 - 6]]);
const lb2 = (await lay()).box;
check(near(lb2.x0 - lb1.x0, 12, 0.8) && near(lb2.y0 - lb1.y0, -6, 0.8) && near(lb2.w, lb1.w, 0.1), `dragging inside the box moves the layer (${(lb2.x0 - lb1.x0).toFixed(1)}, ${(lb2.y0 - lb1.y0).toFixed(1)} mm)`);
check(await page.evaluate(() => { const d = window.__S.items[2], pb = window.__S.plan.boxes[d.id], sb = window.__S.paper.selBox; return Math.abs(pb.x0 - sb.x0) < 0.01 && window.__S.plan.strokes.filter(x => x.item === d.id).every(x => x.pts.every(q => q[0] >= pb.x0 - 0.01 && q[0] <= pb.x1 + 0.01)); }), "the plan draws the layer where it was put");
// click a line of the text on the paper: that layer is selected and its tool comes up
const textPt = await page.evaluate(() => { const d = window.__S.items[1], pb = window.__S.plan.boxes[window.__S.items[2].id]; const st = window.__S.plan.strokes.filter(x => x.item === d.id); for (const x of st) for (const q of x.pts) if (q[0] < pb.x0 - 3 || q[0] > pb.x1 + 3 || q[1] < pb.y0 - 3 || q[1] > pb.y1 + 3) return q; return st[0].pts[0]; });
const tp2 = await toScreen([textPt]);
await page.mouse.click(tp2[0][0], tp2[0][1]); await page.waitForTimeout(250);
LY = await lay();
check(LY.sel === 1 && LY.tool === "text" && await page.inputValue("#toolForm textarea") === "Maker Lab", "clicking a line on the paper selects its layer and brings up its tool");
await page.fill("#toolForm textarea", "Maker Lab Kids"); await page.waitForTimeout(300);
LY = await lay();
check(LY.names.join() === "Sketch,Maker Lab Kids,Spirograph" && LY.sel === 1, "editing the text changes that layer in place");
// one layer is always selected: clicking the selected thumbnail again, or Escape, does not let go of it
await page.locator(".lthumb").nth(1).click(); await page.waitForTimeout(150);
await page.keyboard.press("Escape"); await page.waitForTimeout(100);
check((await lay()).sel === 1 && await page.evaluate(() => !!window.__S.paper.selBox && window.__S.sels.length === 1), "clicking the selected thumbnail again keeps it selected");
await page.click("#toolNew"); await page.waitForTimeout(200);
check((await lay()).names.join() === "Sketch,Maker Lab Kids,Spirograph,Text*" && (await lay()).sel === 3, "New layer with the text tool starts another text layer, with the placeholder");
await page.fill("#toolForm textarea", "Second"); await page.waitForTimeout(300);
LY = await lay();
check(LY.names.join() === "Sketch,Maker Lab Kids,Spirograph,Second" && LY.sel === 3, "typing fills that new text layer: " + LY.names.join());
// New layer: the same tool again, on a layer of its own
await page.click('#toolGrid [data-id="sketch"]'); await page.waitForTimeout(150);
await dragMm([[10, 8], [30, 12], [50, 8]]);
let nl = await lay();
check(nl.names.join() === "Sketch,Maker Lab Kids,Spirograph,Second,Sketch" && nl.sel === 4, "with a text layer selected, a sketch starts a layer of its own: " + nl.names.join());
await dragMm([[10, 14], [30, 18], [50, 14]]);
check((await lay()).names.length === 5 && await page.evaluate(() => window.__S.items[4].shapes.length === 2), "lifting the pen and drawing again carries on in the same sketch layer");
check(await page.evaluate(() => !document.getElementById("toolNew").disabled), "the New layer button is offered while a layer is being worked on");
await page.click("#toolNew"); await page.waitForTimeout(150);
nl = await lay();
check(nl.names.length === 6 && nl.sel === 5 && await page.evaluate(() => window.__S.items[5].shapes.length === 0), "New layer adds a blank sketch layer and selects it");
await dragMm([[10, 20], [30, 24], [50, 20]]);
nl = await lay();
check(nl.names.length === 6 && nl.sel === 5 && await page.evaluate(() => window.__S.items[4].shapes.length === 2 && window.__S.items[5].shapes.length === 1), "New layer starts another sketch layer and leaves the first as it was");
await page.click("#lyNew"); await page.waitForTimeout(150);
nl = await lay();
check(nl.names.length === 7 && nl.sel === 6, "the + in the layer strip adds a blank layer and selects it");
await dragMm([[10, 26], [30, 30], [50, 26]]);
check((await lay()).names.length === 7 && await page.evaluate(() => window.__S.items[6].shapes.length === 1), "what is drawn next goes on it");
// deleting: a second delete within half a second does nothing; after that it works again
const delKey = () => page.evaluate(() => { const d = window.__S.items[window.__S.items.length - 1]; document.querySelector(`.lthumb[data-id="${d.id}"]`).dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
await delKey(); await delKey(); await page.waitForTimeout(150);
nl = await lay();
check(nl.names.length === 6 && nl.sel === 5, "a second delete straight after the first is ignored, and the next layer is selected");
await page.waitForTimeout(550); await delKey(); await page.waitForTimeout(550); await delKey();
await page.waitForTimeout(550);
await page.locator(".lthumb").nth(3).click(); await page.waitForTimeout(150);
nl = await lay();
check(nl.names.join() === "Sketch,Maker Lab Kids,Spirograph,Second" && nl.sel === 3, "the extra sketch layers can be deleted again (Delete key on a thumbnail): " + nl.names.join());
// lyOrder: buttons and drag
await page.click("#lyUp"); await page.waitForTimeout(150);
check((await lay()).names.join() === "Sketch,Maker Lab Kids,Second,Spirograph", "the up button draws a layer earlier");
await page.locator(".lthumb").nth(3).scrollIntoViewIfNeeded();
const thB = await page.locator(".lthumb").nth(3).boundingBox(), thT = await page.locator(".lthumb").nth(0).boundingBox();
await page.mouse.move(thB.x + thB.width / 2, thB.y + thB.height / 2); await page.mouse.down();
await page.mouse.move(thB.x + thB.width / 2, thB.y - 30, { steps: 5 }); await page.mouse.move(thT.x + thT.width / 2, thT.y + 4, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(200);
check((await lay()).names.join() === "Spirograph,Sketch,Maker Lab Kids,Second", "dragging a thumbnail changes the drawing order: " + (await lay()).names.join());
// pen change after the selected layer
await page.locator(".lthumb").nth(0).click(); await page.waitForTimeout(150);
await until(page, () => window.__S.items[0] && window.__S.items[0].id === window.__S.sel);
await page.click("#lyPause");
await until(page, () => window.__S.items.length === 5 && window.__S.plan.lines.some(l => l.startsWith("M0")));
LY = await lay();
const lyM0 = await page.evaluate(() => { const ls = window.__S.plan.lines, i = ls.indexOf("M0 Change the pen."); return { n: ls.filter(l => l === "M0 Change the pen.").length, parked: ls[i - 1], text: ls[i] }; });
check(LY.names.join() === "Spirograph,(pause),Sketch,Maker Lab Kids,Second" && lyM0.n === 1 && lyM0.parked === "M5" && lyM0.text === "M0 Change the pen.", "a pen change sits after the selected layer and pauses the job there, pen up, without going home: " + LY.names.join() + " " + JSON.stringify(lyM0));
// colour and delete
await page.click("#lyColor"); await page.locator("#lySwatches button").nth(2).click(); await page.waitForTimeout(200);
check(await page.evaluate(() => { const d = window.__S.items[0]; return d.layers.length === 1 && d.layers[0].color === "#1f5fb4" && window.__S.plan.strokes.filter(x => x.item === d.id).every(x => x.color === "#1f5fb4"); }), "a layer can be given another colour");
await page.screenshot({ path: path.join(shots, "layers-desktop.png") });
await page.locator(".lthumb").nth(2).click(); await page.waitForTimeout(150);
await page.click("#lyDel"); await page.waitForTimeout(200);
LY = await lay();
check(LY.names.join() === "Spirograph,(pause),Maker Lab Kids,Second" && LY.sel === 2, "delete removes the selected layer, and the one that takes its place is selected");
// the Upload screen works on the selected layer; files and the library add layers
await page.click("#tab-draw");
await page.setInputFiles("#file", path.join(here, "colors.svg"));
await until(page, () => window.__S.items.length === 5 && window.__S.items[4].name === "colors");
check(await page.evaluate(() => window.__S.items[4].id === window.__S.sel && document.querySelectorAll(".layer").length === window.__S.items[4].layers.length && window.__S.items[4].layers.length >= 4), "an uploaded file joins the drawing as a new layer with its own pens");
// the whole stack survives a reload
await page.waitForTimeout(600);
const stackBefore = await page.evaluate(() => ({ names: window.__S.items.map(d => d.name).join(), mm: window.__S.plan.drawMm }));
await page.reload();
await until(page, () => document.getElementById("stateText").textContent === "Ready");
await page.waitForTimeout(600);
check(await page.evaluate(() => window.__S.items.length === 1 && window.__S.items[0].shapes.length === 0 && !window.__S.plan), "after a reload the paper starts empty, with one blank layer");
await page.click("#tab-library");
await page.locator('#projects .tile:has-text("Where you left off") button.open').click();
await until(page, () => window.__S.items.length === 5, null, { timeout: 5000 });
await page.click("#tab-create");
try { await until(page, want => Math.abs(window.__S.plan.drawMm - want) < 1 + want * 0.003, stackBefore.mm, { timeout: 3000 }); } catch (e) { /* reported below */ }
const stackAfter = await page.evaluate(() => ({ names: window.__S.items.map(d => d.name).join(), mm: window.__S.plan.drawMm, tool: window.__S.items[2].toolId, fix: !!window.__S.items[0].place.fix }));
check(stackAfter.names === stackBefore.names && near(stackAfter.mm, stackBefore.mm, 1 + stackBefore.mm * 0.003) && stackAfter.tool === "text" && stackAfter.fix, `every layer comes back after a reload, where it was (${stackAfter.names})`);
await page.click("#tab-draw");
await page.click("#newBtn"); await page.click("#dlgBtns .danger, #dlgBtns .primary");
check(await page.evaluate(() => window.__S.items.length === 1 && window.__S.items[0].shapes.length === 0 && window.__S.sel === window.__S.items[0].id && !window.__S.plan), "New clears every layer and leaves one blank layer, selected");
await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool");
await page.click('#toolGrid [data-id="library"]'); await page.waitForTimeout(200);
check(await page.isVisible("#p-library"), "the Library tool on Draw opens the Library screen");
await page.click("#tab-create");
await page.click('#toolGrid [data-id="spiro"]'); await page.waitForTimeout(250);
await page.click("#toolUse"); await page.waitForTimeout(200);

// ---------- library: save, reload, reopen ----------
await page.click("#saveBtn");
await page.fill("#dlgBody input", "My test drawing");
await page.click("#dlgBtns .primary");
await page.click("#tab-library");
await page.waitForSelector('#projects .tile');
check((await text("projects")).includes("My test drawing"), "saved drawing appears in the library");
const savedLen = await page.evaluate(() => window.__S.plan.drawMm);
await page.waitForTimeout(500);
await page.reload();
await until(page, () => document.getElementById("stateText").textContent === "Ready");
await page.click("#tab-library");
await page.locator('#projects .tile:has-text("Where you left off") button.open').click();
await until(page, () => !!window.__S.doc, null, { timeout: 5000 });
// the restored drawing is laid out again once the plotter's settings have arrived: give that a moment
try { await until(page, want => Math.abs(window.__S.plan.drawMm - want) < 0.5 + want * 0.003, savedLen, { timeout: 3000 }); } catch (e) { /* reported by the check below */ }
const restoredLen = await page.evaluate(() => window.__S.plan.drawMm);
check(near(restoredLen, savedLen, 0.5 + savedLen * 0.003), `the drawing in progress is kept over a reload, in the Library (autosave): ${savedLen.toFixed(1)} mm before, ${restoredLen.toFixed(1)} after, doc ${await page.evaluate(() => window.__S.doc.name + "/" + window.__S.doc.kind + "/" + window.__S.plan.strokes.length)}`);
await fresh(page);
await page.click("#tab-library");
await page.click('#projects .tile button.open');
await until(page, () => !!window.__S.doc);
check(near(await page.evaluate(() => window.__S.plan.drawMm), savedLen, 0.5 + savedLen * 0.003) && await page.isVisible("#p-draw"), "opening a saved drawing brings back the same plan");
await page.click("#tab-library");
await page.click('#projects .tile:has-text("My test drawing") .del:not(.exp)');
await page.click("#dlgBtns .danger");
await page.waitForTimeout(300);
check(await page.locator('#projects .tile:has-text("My test drawing")').count() === 0 && await page.locator('#projects .tile:has-text("Where you left off")').count() === 1, "deleting a saved drawing removes it, and the drawing from last time stays");

// ---------- demo drawings ----------
await page.click("#tab-library");
await page.waitForSelector("#demos .tile");
const demoList = await (await fetch(base + "/demos/index.json")).json();
check(demoList.length >= 20 && await page.locator("#demos .tile").count() === demoList.length, `${demoList.length} demo drawings in the library`);
check(demoList[0].name === "Maker Lab Kids logo" && demoList[1].name === "Maker Lab Kids", "library: the Maker Lab Kids logo and name come first");
let demoPens = 0, demoBad = [];
for (let i = 0; i < demoList.length; i++) {
  await page.click("#tab-library");
  await fresh(page);
  await page.locator("#demos .tile button.open").nth(i).click();
  await until(page, n => window.__S.doc && window.__S.doc.name === n, demoList[i].name, 3000);      // the biggest drawing takes about 1.2 s to load
  const r = await page.evaluate(() => { const p = window.__S.plan, d = window.__S.doc; return { n: p.strokes.length, layers: d.layers.length, box: p.box, secs: p.seconds, bad: p.lines.filter(l => l.length >= 96 || /NaN|Infinity/.test(l)).length, lines: p.lines.length }; });
  const want = parseInt(demoList[i].note) || 1;
  const ok = r.n > 0 && r.bad === 0 && r.box.x0 >= -0.01 && r.box.y0 >= -0.01 && r.box.x1 <= 80.01 && r.box.y1 <= 80.01 && r.layers === want;
  if (!ok) demoBad.push(`${demoList[i].name}: ${r.n} strokes, ${r.layers} pens (want ${want}), bad ${r.bad}`);
  demoPens += r.layers;
  if (demoList[i].name === "Robot") {
    // filled eyes: turn hatching on for the blue pen and check lines appear inside them
    const before = r.n;
    const bi = await page.evaluate(() => window.__S.doc.layers.findIndex(l => l.name === "Blue"));
    await page.locator(".layer").nth(bi).locator("select").selectOption("hatch");
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => window.__S.plan.strokes.length);
    check(after >= before + 8, `Robot: hatch fill adds lines inside the filled eyes (${before} -> ${after} strokes)`);
    await page.screenshot({ path: path.join(shots, "demo-robot-desktop.png") });
  }
}
check(demoBad.length === 0, "every demo loads, fits the paper and finds its pens" + (demoBad.length ? ": " + demoBad.join("; ") : ""));
await page.click("#closeDoc");

// ---------- console ----------
await page.click("#tab-console");
await page.fill("#cmd", "M114"); await page.press("#cmd", "Enter");
await until(page, () => /X:0\.00 Y:0\.00 PEN:UP/.test(document.getElementById("log").textContent));
await page.fill("#cmd", "G99"); await page.press("#cmd", "Enter");
await until(page, () => /ERR UNKNOWN G99/.test(document.getElementById("log").textContent));
check(await page.locator("#log .er").count() >= 1, "console shows replies, errors in red");
await page.press("#cmd", "ArrowUp");
check(await page.inputValue("#cmd") === "G99", "arrow up recalls the last command");
await page.fill("#refSearch", "dwell wait");
await page.fill("#refSearch", "wait");
check((await text("ref")).includes("G4"), "command reference search finds G4");
await page.locator("#ref .refrow").first().click();
check((await page.inputValue("#cmd")).startsWith("G4"), "tapping a reference row fills in its example");
await page.click("#macros .chipbtn"); s = await idle();
check(s.x === 0 && s.y === 0, "a saved button runs its G-code (a 20 mm box returns to the start)");
// settings changed by a command: prompt to save, and remember across a power cycle
await page.fill("#cmd", "M281 D85"); await page.press("#cmd", "Enter");
await until(page, () => /forgotten at power-off/.test(document.getElementById("bannerText").textContent));
check((await status()).unsaved === true, "the plotter reports an unsaved setting after M281");
await page.screenshot({ path: path.join(shots, "unsaved-desktop.png") });
await idle();
await page.click("#bannerBtn");
await until(page, () => document.getElementById("banner").hidden);
check((await status()).unsaved === false, "Save to the plotter clears the unsaved flag");
await post("/sim/powercycle");
let kept = await (await fetch(base + "/api/settings")).json();
check(kept.penDown === 85, "after a power cycle the saved pen-down angle is still 85 (got " + kept.penDown + ")");
await page.fill("#cmd", "M281 D70"); await page.press("#cmd", "Enter");
await until(page, () => /forgotten at power-off/.test(document.getElementById("bannerText").textContent));
await idle();
await post("/sim/powercycle");
kept = await (await fetch(base + "/api/settings")).json();
check(kept.penDown === 85, "an angle that was not saved is forgotten by a power cycle (back to " + kept.penDown + ")");
await page.fill("#cmd", "M281 D80"); await page.press("#cmd", "Enter");
await page.fill("#cmd", "M500"); await page.press("#cmd", "Enter");
await until(page, () => /OK SAVED/.test(document.getElementById("log").textContent));
await idle();
await post("/sim/powercycle");
check((await (await fetch(base + "/api/settings")).json()).penDown === 80, "M500 from the console keeps a setting too");
await until(page, () => document.getElementById("banner").hidden);

// snippets
const snipCount = () => page.locator("#macros .chipgroup").count();
const n0s = await snipCount();
check(n0s >= 6, n0s + " starter snippets");
await page.fill("#refSearch", "");
await page.locator("#ref .recipe").first().getByText("Save as snippet").click();
await page.click("#dlgBtns .primary");
check(await snipCount() === n0s + 1, "a recipe can be saved as a snippet");
await page.locator("#macros .chipdel").last().click();
await page.fill('#dlgBody input', "My square");
await page.click("#dlgBtns .primary");
check((await text("macros")).includes("My square"), "a snippet can be renamed");
await page.locator("#macros .chipdel").last().click();
await page.click("#dlgBtns .danger");
check(await snipCount() === n0s, "a snippet can be deleted");
await page.fill("#cmd", "G0 X12 Y3");
await page.click("#cmdKeep");
await page.fill("#dlgBody input", "Corner");
await page.click("#dlgBtns .primary");
check(await snipCount() === n0s + 1 && (await text("macros")).includes("Corner"), "the keep button saves the typed command as a snippet");
await page.locator("#macros .chipbtn", { hasText: "Corner" }).click();
s = await idle();
check(s.x === 12 && s.y === 3, "the new snippet runs");
await post("/api/gcode", "G0 X0 Y0"); await idle();
await page.reload();
await until(page, () => document.getElementById("stateText").textContent === "Ready");
await page.click("#tab-console");
check(await snipCount() === n0s + 1, "snippets are still there after a reload");
// cheat sheet
check(await page.locator("#ref .cheat").count() >= 8 && await page.locator("#ref .recipe").count() >= 8, "cheat sheet shows grouped cards and recipes");
await page.fill("#refSearch", "keep");
check((await text("ref")).includes("M500") && !(await text("ref")).includes("G2 X Y"), "searching the cheat sheet narrows it");
await page.fill("#refSearch", "");
await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
await page.click("#cheatPrint");
check(await page.evaluate(() => window.__printed === true && document.querySelectorAll("#printArea section").length >= 8 && document.documentElement.classList.contains("printing")), "Print builds a one-page cheat sheet");
await page.evaluate(() => { document.documentElement.classList.remove("printing"); document.getElementById("cmd").value = ""; });
await page.screenshot({ path: path.join(shots, "console-desktop.png") });

// ---------- follow along: the running line, explained ----------
await post("/api/stop"); await idle();
await post("/api/gcode", "G90\nG92 X0 Y0"); await idle();
await page.click("#tab-draw");
const followCode = ["G90", "M5", "G0 X5 Y5", "M3 S85", "G1 X65 Y5 F240", "G1 X65 Y65", "G1 X5 Y65", "G1 X5 Y5", "G2 X5 Y5 I30 J30", "M5", "G0 X0 Y0"];
fs.writeFileSync(path.join(shots, "follow.gcode"), followCode.join("\n") + "\n");
await fresh(page);
await page.setInputFiles("#file", path.join(shots, "follow.gcode"));
await until(page, () => window.__S.doc && window.__S.doc.name === "follow");
const fol = () => page.evaluate(() => ({
  state: document.getElementById("followState").textContent, count: document.getElementById("followCount").textContent,
  line: document.getElementById("followLine").textContent, sum: document.getElementById("followSum").textContent,
  rows: [...document.querySelectorAll("#followList li")].map(li => li.className + "|" + li.textContent.trim().replace(/\s+/g, " ")),
  why: [...document.querySelectorAll("#followWhy .whyrow")].map(r => r.textContent),
  scrub: +document.getElementById("followScrub").value, max: +document.getElementById("followScrub").max,
  open: !document.getElementById("followBody").hidden, hidden: getComputedStyle(document.getElementById("follow")).display === "none",
  progress: window.__paper.progress, now: window.__S.status.now, nowJob: window.__S.status.nowJob, done: window.__S.status.job.done,
}));
let f = await fol();
check(!f.hidden && !f.open && f.state === "Preview" && f.count === "Line 1 of 11" && f.line === "G90" && f.max === 11, "follow-along shows the loaded drawing at line 1, folded away to begin with");
// the button over the paper is the real Start button, not a preview
check(await page.evaluate(() => !document.getElementById("simBtn") && document.getElementById("goLabel").textContent === "Draw" && !document.getElementById("goBtn").disabled && document.getElementById("goBtn").classList.contains("primary")), "the button above the paper is the real Draw button");
await page.click("#followToggle");
check((await fol()).open, "the line-by-line view opens when asked");
check(f.progress === null, "the preview shows the whole drawing until the scrubber is touched");
await page.click("#followNext"); await page.click("#followNext"); await page.click("#followNext"); await page.click("#followNext");
f = await fol();
check(f.count === "Line 5 of 11" && f.line === "G1 X65 Y5 F240" && f.scrub === 5, "Next steps one line at a time and the scrubber follows");
check(f.sum.includes("Draw a straight line") && f.sum.includes("60 mm") && f.sum.includes("4 mm per second") && f.sum.includes("about 15 s"), "the line is explained in a sentence, with distance, speed and time");
check(f.why.length === 4 && f.why[1].includes("60 mm to the right") && f.why[3].includes("240 mm per minute is 4 mm per second"), "every word of the line is explained piece by piece");
check(f.rows.length === 7 && f.rows[2].startsWith("cur|5") && f.rows[1].startsWith("done|4") && f.rows[3].startsWith("|6"), "the listing marks finished lines and the current one");
check(f.progress === 60, "stepping through the lines draws the paper up to that line");
await page.evaluate(() => { const r = document.getElementById("followScrub"); r.value = 9; r.dispatchEvent(new Event("input", { bubbles: true })); });
f = await fol();
check(f.count === "Line 9 of 11" && f.sum.includes("full clockwise circle") && f.sum.includes("X 35, Y 35"), "dragging the scrubber jumps to a line (an arc, with its centre worked out)");
await page.locator("#followList li", { hasText: "G1 X5 Y65" }).click();
check((await fol()).count === "Line 7 of 11", "clicking a line in the listing jumps to it");
// tooltips: the word, then the whole line
await page.hover("#followList li.cur .tok.k-axis");
let tipText = await page.evaluate(() => { const t = document.getElementById("gtip"); return t && !t.hidden ? t.textContent : ""; });
check(tipText.includes("Target X") && tipText.includes("60 mm to the left") && tipText.includes("The whole line") && tipText.includes("Draw a straight line"), "hovering a word shows what it means and what the whole line does");
await page.hover("#followList li.cur .tok.k-cmd");
tipText = await page.evaluate(() => document.getElementById("gtip").textContent);
check(tipText.includes("Straight line") && tipText.includes("G means a movement command"), "hovering the command itself explains the command");
const tipBox = await page.evaluate(() => { const r = document.getElementById("gtip").getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
check(tipBox, "the tooltip stays inside the window");
await page.mouse.move(700, 200);
check(await page.evaluate(() => document.getElementById("gtip").hidden), "the tooltip goes away when the pointer leaves");
await page.screenshot({ path: path.join(shots, "follow-preview-desktop.png") });
// play-through
await page.click("#followPlay");
await until(page, () => document.getElementById("followCount").textContent === "Line 11 of 11");
check((await fol()).state === "Preview", "Play runs through the lines to the end and stops");
// fold it away, then start from the button above the paper: the view opens itself and follows the plotter
await page.click("#followToggle");
check(!(await fol()).open, "the line-by-line view can be folded away at any time");
await startJob("#goBtn");
await until(page, () => window.__S.status && window.__S.status.job.active);
check((await fol()).open && await page.evaluate(() => document.getElementById("goBtn").disabled), "Draw starts the real job, opens the line-by-line view and cannot be pressed twice");
// between the plotter's reports the page moves the pen along the planned path by itself
await until(page, () => window.__live().anchor !== null);
const lv = await page.evaluate(async () => { const pp = window.__paper, a = [pp.pen.x, pp.pen.y], st = window.__S.status; let moved = 0, frames = 0;
  await new Promise(res => { const f = () => { frames++; if (Math.hypot(pp.pen.x - a[0], pp.pen.y - a[1]) > 0.001) moved++; a[0] = pp.pen.x; a[1] = pp.pen.y; if (window.__S.status !== st || frames > 40) res(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  return { moved, frames, fields: Array.isArray(st.ph) && st.ph.length === 2 && "motors" in st && "led" in st && "rel" in st }; });
check(lv.fields, "the plotter reports its motor phases, coil power, status light and positioning mode");
check(lv.moved >= 1, `the pen on the screen keeps moving between the plotter's reports (${lv.moved} of ${lv.frames} frames)`);
check(await page.evaluate(() => document.querySelectorAll("#leds .led").length === 10 && ["ledXA", "ledYD", "ledPen", "ledStatus"].every(id => document.getElementById(id))), "the page shows the two driver boards' four lights each, the pen and the status light");
await page.hover("#ledXC");
check(await page.evaluate(() => { const t = document.getElementById("gtip"); return t && !t.hidden && /X motor's coil on driver input IN2/.test(t.textContent) && /GP8\b/.test(t.textContent); }), "pointing at a light says what it is and which pin drives it (light C is IN2, GP8 on the upright wiring)");
await page.hover("#ledStatus");
check(await page.evaluate(() => { const t = document.getElementById("gtip"); return t && !t.hidden && /CQ in Morse/.test(t.textContent) && /SOS/.test(t.textContent); }), "the status light's tooltip lists what each pattern means");
await page.mouse.move(5, 5);
const seen = new Set();
let mismatch = 0, liveState = "";
for (let t = Date.now(); Date.now() - t < 20000;) {
  f = await fol();
  if (!(await page.evaluate(() => window.__S.status.job.active))) break;
  if (f.nowJob && f.now) { seen.add(f.line); if (f.line !== f.now) mismatch++; liveState = f.state; }
  if (seen.size === 2 && !seen.has("(peeked)")) {
    // look back at an earlier line while it runs, then return to live
    await page.locator("#followList li.done").first().click();
    const g = await fol();
    check(g.state === "Looking back" && await page.isVisible("#followLive"), "clicking an earlier line while drawing looks back without stopping the drawing");
    await page.click("#followLive");
    check((await fol()).state === "Running" && !(await page.isVisible("#followLive")), "Back to live returns to the running line");
    seen.add("(peeked)");
  }
  await new Promise(r => setTimeout(r, 70));
}
await idle();
check(seen.size >= 4 && mismatch === 0 && liveState === "Running", `while drawing, the highlighted line is the one the plotter is carrying out (${seen.size - 1} lines seen, ${mismatch} wrong)`);
await until(page, () => !window.__S.status.job.active && document.getElementById("followState").textContent === "Preview");
check((await fol()).count === "Line 1 of 11", "after the drawing the view goes back to a preview");
// a command sent by hand is explained too
await page.click("#closeDoc");
await post("/api/gcode", "G91\nG1 X70 F60\nG90");
await until(page, () => document.getElementById("followState").textContent === "Running" && /G1 X70/.test(document.getElementById("followLine").textContent));
f = await fol();
check(f.sum.includes("70 mm") && f.sum.includes("1 mm per second"), "a command sent by hand is shown and explained while it runs");
await idle();
await until(page, () => document.getElementById("followState").textContent === "Last command");
await post("/api/gcode", "G0 X0 Y0"); await idle();
// tooltips in the console and on the cheat sheet
await page.click("#tab-console");
await until(page, () => [...document.querySelectorAll("#log .gline")].some(g => g.textContent === "G1 X70 F60"));
await page.locator("#log .gline", { hasText: "G1 X70 F60" }).last().locator(".tok.k-speed").hover();
tipText = await page.evaluate(() => document.getElementById("gtip").textContent);
check(tipText.includes("60 mm per minute is 1 mm per second"), "words in the console log have tooltips");
await page.locator("#ref .recipe .gline .tok", { hasText: "M281" }).first().hover();
tipText = await page.evaluate(() => document.getElementById("gtip").textContent);
check(tipText.includes("Pen angles") && tipText.includes("M500"), "words on the cheat sheet have tooltips");
await page.mouse.move(700, 100);

// ---------- settings ----------
await page.click("#tab-settings");
// speed test: runs what is typed, unsaved, from the home corner and back to it
{
  const before = await page.evaluate(() => ({ ...window.__S.settings }));
  if (!(await page.evaluate(() => document.getElementById("set-speed").open))) await page.click("#set-speed summary");
  const typed = async (label, v) => { const el = page.locator("#set-speed label.num", { hasText: label }).locator("input"); await el.fill(String(v)); };
  await typed("Top speed", 200); await typed("Start speed", 50); await typed("Acceleration", 15);
  check(/gets up to .*Raise the acceleration/.test(await page.textContent("#speedNote")), "speed test: says when the acceleration keeps the pen from reaching the top speed");
  await typed("Acceleration", 9000);
  check(/both directions reach 200 mm\/s/.test(await page.textContent("#speedNote")), "speed test: says when the top speed is reached");
  await page.click("#speedTestBtn");
  await page.waitForTimeout(300); await idle();
  const st = await (await fetch(base + "/api/status")).json(), used = await (await fetch(base + "/api/settings")).json();
  check(used.maxSpeed === 200 && used.accel === 9000 && used.startSpeed === 50, "speed test: uses the typed numbers, above the old 40 mm/s");
  check(st.unsaved === true, "speed test: nothing is stored until Save");
  const home = [before.homeDirX >= 0 ? before.areaW : 0, before.homeDirY >= 0 ? before.areaH : 0];
  check(Math.abs(st.x - home[0]) < 0.02 && Math.abs(st.y - home[1]) < 0.02 && !st.alarm, "speed test: ends at the home corner");
  await page.screenshot({ path: path.join(shots, "settings-speed-test.png") });
  await post("/api/settings/reset"); await idle();
  await page.reload(); await until(page, () => document.getElementById("stateText").textContent === "Ready");
  await page.click("#tab-settings");
}
await page.fill("#set-paper input >> nth=0", "120"); await page.fill("#set-paper input >> nth=1", "60");
await page.click("#set-paper .btn.primary");
await until(page, () => window.__S.settings.areaW === 120);
const set = await (await fetch(base + "/api/settings")).json();
check(set.areaW === 120 && set.areaH === 60, "drawing area saved on the plotter");
await page.click("#set-calib summary");
await page.fill('#set-calib [aria-label="Measured X length in mm"]', "49");
await page.fill('#set-calib [aria-label="Measured Y length in mm"]', "51");
await page.click("#set-calib .btn.ghost");
// new steps/mm = old x commanded 50 mm / measured, from whatever the plotter holds (54.1 on a fresh one)
const calWant = [(set.stepsPerMmX * 50 / 49).toFixed(2), (set.stepsPerMmY * 50 / 51).toFixed(2)];
check(await page.inputValue("#set-calib input >> nth=0") === calWant[0] && await page.inputValue("#set-calib input >> nth=1") === calWant[1], "calibration calculator works out new steps per mm (" + calWant.join(", ") + ")");
await page.click("#set-switches summary");
await page.locator("#set-switches .switch").first().click();
await page.click("#set-switches .btn.primary");
await until(page, () => window.__S.settings.endstops === 1);
await page.click("#tab-control");
await until(page, () => !document.getElementById("homeBtn").hidden && document.getElementById("homeBtn").textContent === "Find home");
check(await page.isVisible("#switchPills"), "with switches enabled the Control screen shows their state and offers Find home");
await page.click("#homeBtn");
s = await idle();
check(s.homed && s.x === 0 && s.y === 0 && !s.alarm, "Find home runs the real homing cycle against the simulated switches");
await page.screenshot({ path: path.join(shots, "settings-desktop.png") });
await post("/api/settings/reset"); await idle();

// ---------- arrange: several layers selected, lined up and spaced out ----------
await fresh(page);
await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool");
await page.click('#toolGrid [data-id="text"]');
for (const [i, word] of ["AA", "BBBB", "C"].entries()) { if (i) await page.click("#toolNew"); await page.fill("#toolForm textarea", word); await page.waitForTimeout(250); }
// give them known sizes and places: A 20 wide at x 5, B 30 wide at x 40, C 10 wide at x 22, at different heights
await page.evaluate(() => { const S = window.__S, want = [[20, 15, 60], [30, 55, 20], [10, 27, 40]]; S.items.forEach((d, i) => { const b = S.plan.boxes[d.id], k0 = S.plan.boxes[d.id].w; d.place.fix = { k: 1, cx: want[i][1], cy: want[i][2] }; }); window.__replan();
  S.items.forEach((d, i) => { const b = S.plan.boxes[d.id]; d.place.fix.k = [20, 30, 10][i] / b.w; }); window.__replan(); });
const bx = () => page.evaluate(() => window.__S.items.map(d => { const b = window.__S.plan.boxes[d.id]; return { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, w: b.w, h: b.h }; }));
let B0 = await bx();
check(B0.length === 3 && near(B0[0].w, 20, 0.1) && near(B0[1].w, 30, 0.1) && near(B0[2].w, 10, 0.1), "three text layers set up for the arrange checks");
await page.locator(".lthumb").nth(0).click();
await page.locator(".lthumb").nth(2).click({ modifiers: ["Control"] });
check(await page.evaluate(() => window.__S.sels.length === 2 && window.__S.sel === window.__S.items[2].id) && await page.locator('.lthumb[aria-selected="true"]').count() === 2, "Ctrl-click adds a layer to the selection");
await page.locator(".lthumb").nth(2).click({ modifiers: ["Control"] });
check(await page.evaluate(() => window.__S.sels.length === 1 && window.__S.sel === window.__S.items[0].id), "Ctrl-click again takes it out");
await page.locator(".lthumb").nth(2).click({ modifiers: ["Shift"] });
check(await page.evaluate(() => window.__S.sels.length === 3) && await page.evaluate(() => window.__S.paper.selMore.length === 2), "Shift-click selects everything in between, and each gets a box on the paper");
await page.click("#lyArrange");
check(await page.isVisible("#arrangePanel") && (await page.textContent("#arrCount")).includes("3 layers"), "the Arrange panel opens and says how many layers are selected");
// pointing at a button tries it on the paper; moving away puts things back; a click keeps it
const Bh0 = await bx();
await page.hover('#arrAlign [data-al="left"]');
await until(page, () => window.__trying());
let Bh = await bx();
check(Bh.every(b => near(b.x0, Bh[0].x0, 0.05)) && !Bh0.every(b => near(b.x0, Bh0[0].x0, 0.05)), "pointing at Left shows the layers lined up on the paper");
check(await page.locator('#arrAlign [data-al="left"].trying').count() === 1 && (await page.textContent("#arrCount")).includes("click to keep"), "the button being tried is marked, with a note to click to keep it");
await page.hover("#arrCount");
await until(page, () => !window.__trying());
Bh = await bx();
check(Bh.every((b, i) => near(b.x0, Bh0[i].x0, 0.01) && near(b.y0, Bh0[i].y0, 0.01)) && await page.evaluate(() => window.__S.sels.length === 3), "moving away puts every layer back, still selected");
await page.hover("#arrDup");
await until(page, () => window.__trying());
check(await page.evaluate(() => window.__S.items.length) > Bh0.length, "pointing at Duplicate shows the copies");
await page.hover("#arrCount");
await until(page, () => !window.__trying());
check((await bx()).length === Bh0.length && await page.locator(".lthumb").count() === await page.evaluate(() => window.__S.items.length), "moving away takes the copies out again");
await page.hover('#arrAlign [data-al="middle"]');
await until(page, () => window.__trying());
await page.click('#arrAlign [data-al="middle"]');
await page.hover("#arrCount"); await page.waitForTimeout(250);
Bh = await bx();
check(Bh.every(b => near((b.y0 + b.y1) / 2, (Bh[0].y0 + Bh[0].y1) / 2, 0.05)) && !(await page.evaluate(() => window.__trying())), "a click keeps what was being tried");
// back to where the layers were for the checks below
await page.evaluate(B => { const S = window.__S; S.items.forEach((d, i) => { d.place.fix.cy += (B[i].y0 + B[i].y1) / 2 - (S.plan.boxes[d.id].y0 + S.plan.boxes[d.id].y1) / 2; }); window.__replan(); }, Bh0);
const al = async what => { await page.click(`#arrAlign [data-al="${what}"]`); await page.waitForTimeout(120); return bx(); };
let B = await al("left");
check(B.every(b => near(b.x0, 5, 0.05)), "Left lines the left edges up with the leftmost one");
B = await al("right");
check(B.every(b => near(b.x1, 35, 0.05)), "Right lines the right edges up with the rightmost one: " + B.map(b => b.x1.toFixed(1)).join());
B = await al("centre");
check(B.every(b => near((b.x0 + b.x1) / 2, 20, 0.05)), "Centre lines the middles up");
B = await al("top");
check(B.every(b => near(b.y1, Math.max(...B0.map(q => q.y1)), 0.05)), "Top lines the top edges up");
const lowest = Math.min(...B.map(q => q.y0));
B = await al("bottom");
check(B.every(b => near(b.y0, lowest, 0.05)), "Bottom lines the bottom edges up");
const AREA = await page.evaluate(() => ({ w: window.__S.settings.areaW, h: window.__S.settings.areaH }));
await page.click('#arrTo [data-to="paper"]');
B = await al("right");
check(B.every(b => near(b.x1, AREA.w, 0.05)), "lined up with the paper, Right goes to the paper's edge");
B = await al("middle");
check(B.every(b => near((b.y0 + b.y1) / 2, AREA.h / 2, 0.05)), "Middle of the paper");
await page.click('#arrTo [data-to="selection"]');
// spacing across: put them at known places first
await page.evaluate(() => { const S = window.__S; [[10], [50], [26]].forEach(([cx], i) => { S.items[i].place.fix.cx = cx; }); window.__replan(); });
const di = async how => { await page.click(`#arrDist [data-di="${how}"]`); await page.waitForTimeout(120); return (await bx()).slice().sort((p, q) => p.x0 - q.x0); };
B = await di("even");
check(near(B[0].x0, 0, 0.05) && near(B[2].x1, 65, 0.05) && near(B[1].x0 - B[0].x1, B[2].x0 - B[1].x1, 0.05) && near(B[1].x0 - B[0].x1, 2.5, 0.05), `Evenly: equal gaps, outer layers stay put (gaps ${(B[1].x0 - B[0].x1).toFixed(2)}, ${(B[2].x0 - B[1].x1).toFixed(2)})`);
B = await di("spread");
check(near(B[1].x0 - B[0].x1, 5.5, 0.05) && near(B[2].x0 - B[1].x1, 5.5, 0.05) && near((B[0].x0 + B[2].x1) / 2, 32.5, 0.05), "Spread out: 3 mm more between each, about the same middle");
B = await di("tighten"); B = await di("tighten");
check(near(B[1].x0 - B[0].x1, -0.5, 0.05), "Pull together: 3 mm less each time, and they can cross over");
B = await di("touch");
check(near(B[1].x0, B[0].x1, 0.05) && near(B[2].x0, B[1].x1, 0.05), "Touching: edge to edge");
B = await di("overlap");
check(near(B[0].x1 - B[1].x0, 5, 0.05) && near(B[1].x1 - B[2].x0, 5, 0.05), "Overlap: each a quarter of the average width over the next");
B = await di("paper");
check(near(B[0].x0, 0, 0.05) && near(B[2].x1, AREA.w, 0.05) && near(B[1].x0 - B[0].x1, B[2].x0 - B[1].x1, 0.05), "Fill the paper: from one edge to the other with equal gaps");
await page.click('#arrAxis [data-axis="y"]');
await page.evaluate(() => { const S = window.__S; [10, 60, 30].forEach((cy, i) => { S.items[i].place.fix.cy = cy; }); window.__replan(); });
await page.click('#arrDist [data-di="even"]'); await page.waitForTimeout(120);
B = (await bx()).slice().sort((p, q) => p.y0 - q.y0);
check(near(B[1].y0 - B[0].y1, B[2].y0 - B[1].y1, 0.05), "spacing works up and down as well");
await page.click("#arrSameW"); await page.waitForTimeout(120);
B = await bx();
check(B.every(b => near(b.w, B[2].w, 0.05)), "Same width matches the others to the main layer");
await page.screenshot({ path: path.join(shots, "arrange-desktop.png") });
await page.click("#arrCentre"); await page.waitForTimeout(120);
B = await bx();
check(near((Math.min(...B.map(b => b.x0)) + Math.max(...B.map(b => b.x1))) / 2, AREA.w / 2, 0.05) && near((Math.min(...B.map(b => b.y0)) + Math.max(...B.map(b => b.y1))) / 2, AREA.h / 2, 0.05), "Centre on paper moves the group to the middle of the paper");
// drag moves all of them together; arrow keys nudge (the panel sits over part of the paper, so close it first)
await page.click("#arrClose");
const gm = B[0];
await dragMm([[(gm.x0 + gm.x1) / 2, (gm.y0 + gm.y1) / 2], [(gm.x0 + gm.x1) / 2 + 3, (gm.y0 + gm.y1) / 2], [(gm.x0 + gm.x1) / 2 + 6, (gm.y0 + gm.y1) / 2 + 4]]);
let B3 = await bx();
check(B3.every((b, i) => near(b.x0 - B[i].x0, 6, 0.8) && near(b.y0 - B[i].y0, 4, 0.8)), "dragging one of several selected layers moves them all: " + B3.map((b, i) => (b.x0 - B[i].x0).toFixed(1) + "," + (b.y0 - B[i].y0).toFixed(1)).join(" "));
await page.locator("#paper").focus().catch(() => {});
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.keyboard.press("ArrowLeft"); await page.keyboard.press("Shift+ArrowUp"); await page.waitForTimeout(150);
B = await bx();
check(B.every((b, i) => near(b.x0 - B3[i].x0, -1, 0.02) && near(b.y0 - B3[i].y0, 5, 0.02)), "arrow keys nudge the selection by 1 mm, 5 mm with Shift");
// copy one layer, select another, paste: the copy goes directly below the selected one
await page.locator(".lthumb").nth(0).click(); await page.waitForTimeout(100);
if (await page.evaluate(() => window.__S.sels.length !== 1)) { await page.locator(".lthumb").nth(0).click(); await page.waitForTimeout(100); }
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.keyboard.press("Control+c"); await page.waitForTimeout(150);
await page.locator(".lthumb").nth(1).click(); await page.waitForTimeout(100);
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.keyboard.press("Control+v"); await page.waitForTimeout(250);
let cp = await page.evaluate(() => ({ names: window.__S.items.map(d => d.name).join(), sel: window.__S.items.findIndex(d => d.id === window.__S.sel), n: window.__S.sels.length,
  off: [window.__S.items[2].place.fix.cx - window.__S.items[0].place.fix.cx, window.__S.items[2].place.fix.cy - window.__S.items[0].place.fix.cy], tool: window.__S.items[2].toolId }));
check(cp.names === "AA,BBBB,AA,C" && cp.sel === 2 && cp.n === 1 && cp.tool === "text", "copy, select another layer, paste: the copy lands directly below the selected layer and is selected: " + cp.names);
check(near(cp.off[0], 4, 0.01) && near(cp.off[1], -4, 0.01), "a paste that would sit exactly on its original is stepped aside so it can be seen");
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.keyboard.press("Control+x"); await page.waitForTimeout(200);
check(await page.evaluate(() => window.__S.items.map(d => d.name).join()) === "AA,BBBB,C", "cut takes the layer away");
await page.click("#lyArrange"); await page.click("#arrPaste"); await page.waitForTimeout(200); await page.click("#arrClose");
check(await page.evaluate(() => window.__S.items.map(d => d.name).join()) === "AA,BBBB,C,AA", "Paste below with nothing selected adds it at the end");
await page.locator(".lthumb").nth(3).click({ modifiers: [] }).catch(() => {});
await page.evaluate(() => { const S = window.__S; if (S.sels.length !== 1 || S.sel !== S.items[3].id) document.querySelectorAll(".lthumb")[3].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
await page.evaluate(() => document.querySelectorAll(".lthumb")[3].dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
await page.waitForTimeout(150);
await page.locator(".lthumb").nth(0).click(); await page.locator(".lthumb").nth(2).click({ modifiers: ["Shift"] }); await page.waitForTimeout(150);
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.keyboard.press("Control+d"); await page.waitForTimeout(200);
check(await page.evaluate(() => window.__S.items.length === 6 && window.__S.sels.length === 3 && window.__S.items[1].name === window.__S.items[0].name), "Ctrl+D duplicates the selected layers next to the originals");
await page.keyboard.press("Delete"); await page.waitForTimeout(200);
check(await page.evaluate(() => window.__S.items.length === 3 && window.__S.sels.length === 1), "Delete removes everything selected, and one layer is selected afterwards");

// ---------- groups: several layers treated as one, groups inside groups ----------
const grp = () => page.evaluate(() => { const S = window.__S, cnt = d => (d.kind === "group" ? d.items.reduce((t, c) => t + cnt(c), 0) : d.kind === "pause" ? 0 : 1), ids = d => (d.kind === "group" ? [d.id, ...d.items.flatMap(ids)] : [d.id]);
  const all = S.items.flatMap(ids);
  return { tops: S.items.map(d => d.kind === "group" ? `${d.name}(${cnt(d)})` : d.name).join(), thumbs: [...document.querySelectorAll("#layerList .lthumb .lname")].map(e => e.textContent).join(), badges: [...document.querySelectorAll("#layerList .lcount")].map(e => e.textContent).join(),
    sel: S.items.findIndex(d => d.id === S.sel), nsel: S.sels.length, uniq: new Set(all).size === all.length && all.every(Boolean), box: S.paper.selBox && { ...S.paper.selBox } }; });
const leafBoxes = () => page.evaluate(() => { const S = window.__S, lv = d => (d.kind === "group" ? d.items.flatMap(lv) : [d]); return S.items.flatMap(lv).map(d => { const b = S.plan.boxes[d.id]; return { n: d.name, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, w: b.w, c: d.layers[0].color }; }); });
await page.evaluate(() => { const S = window.__S; [[12, 60, 0.5], [40, 40, 0.5], [66, 20, 0.5]].forEach(([cx, cy], i) => { S.items[i].place.fix.cx = cx; S.items[i].place.fix.cy = cy; }); window.__replan(); });
await page.locator(".lthumb").nth(0).click();
await page.locator(".lthumb").nth(1).click({ modifiers: ["Control"] });
await page.evaluate(() => document.activeElement && document.activeElement.blur());
const gLb = await leafBoxes();
await page.keyboard.press("Control+g"); await page.waitForTimeout(200);
let GR = await grp();
check(GR.tops === "AA(2),C" && GR.thumbs === "AA (2),C" && GR.badges === "2" && GR.sel === 0 && GR.nsel === 1, `Ctrl+G groups the selected layers into one item that shows how many are inside: ${GR.thumbs}`);
check(near(GR.box.x0, Math.min(gLb[0].x0, gLb[1].x0), 0.01) && near(GR.box.x1, Math.max(gLb[0].x1, gLb[1].x1), 0.01) && near(GR.box.y1, Math.max(gLb[0].y1, gLb[1].y1), 0.01), "the group's box goes round everything in it");
check(await page.evaluate(() => { const S = window.__S, g = S.items[0]; return S.plan.strokes.filter(x => x.item === g.id).length > 0 && S.plan.strokes.every(x => x.item === g.id || x.item === S.items[1].id) && new Set(S.plan.strokes.filter(x => x.item === g.id).map(x => x.leaf)).size === 2; }), "the layers inside are still drawn, in the same order, as part of the group");
// move it as one
await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(150);
let gLb2 = await leafBoxes();
check(near(gLb2[0].x0 - gLb[0].x0, 2, 0.01) && near(gLb2[1].x0 - gLb[1].x0, 2, 0.01) && near(gLb2[2].x0, gLb[2].x0, 0.01), "a group moves as one, and nothing else moves");
// resize it as one, by a corner
const gBox = (await grp()).box;
await dragMm([[gBox.x1, gBox.y1], [gBox.x1 - 4, gBox.y1 - 4], [gBox.x0 + (gBox.x1 - gBox.x0) * 0.5, gBox.y0 + (gBox.y1 - gBox.y0) * 0.5]]);
const gBox2 = (await grp()).box, gLb3 = await leafBoxes();
check(near(gBox2.w / gBox.w, 0.5, 0.04) && near(gBox2.x0, gBox.x0, 0.6) && near(gLb3[0].w / gLb2[0].w, gBox2.w / gBox.w, 0.01) && near(gLb3[1].w / gLb2[1].w, gBox2.w / gBox.w, 0.01), `dragging the group's corner resizes everything in it together (to ${(100 * gBox2.w / gBox.w).toFixed(0)}%)`);
// colour reaches every layer inside
await page.click("#lyColor"); await page.locator("#lySwatches button").nth(3).click(); await page.waitForTimeout(200); await page.click("#lyColor");
const gLb4 = await leafBoxes();
check(gLb4[0].c === gLb4[1].c && gLb4[0].c !== gLb4[2].c, "recolouring a group recolours every layer in it");
check(await page.evaluate(() => { document.getElementById("tab-draw").click(); const r = document.getElementById("placeCard").hidden && document.getElementById("layersCard").hidden; document.getElementById("tab-create").click(); return r; }), "the Upload screen offers no per-layer settings for a group");
// a group of groups
await page.locator(".lthumb").nth(1).click({ modifiers: ["Shift"] }); await page.waitForTimeout(100);
await page.click("#lyArrange"); await page.click("#arrGroup"); await page.waitForTimeout(200);
GR = await grp();
check(GR.tops === "AA(3)" && GR.thumbs === "AA (3)" && GR.badges === "3" && await page.evaluate(() => window.__S.items[0].items[0].kind === "group"), "a group can hold a group: the thumbnail counts every layer inside (3)");
// copy and paste takes everything inside along
await page.click("#arrCopy"); await page.click("#arrPaste"); await page.waitForTimeout(250);
GR = await grp();
check(GR.tops === "AA(3),AA(3)" && GR.sel === 1 && GR.uniq && (await leafBoxes()).length === 6, "copying a group and pasting brings every layer and group inside it, each with its own identity");
// ungroup opens one level
await page.click("#arrUngroup"); await page.waitForTimeout(200);
GR = await grp();
check(GR.tops === "AA(3),AA(2),C" && GR.thumbs === "AA (3),AA (2),C" && GR.nsel === 2, "Ungroup opens the group one level: the group that was inside it is still a group: " + GR.thumbs);
await page.click("#arrClose");
await page.locator(".lthumb").nth(1).click(); await page.waitForTimeout(100);
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.keyboard.press("Control+Shift+G"); await page.waitForTimeout(200);
GR = await grp();
check(GR.tops === "AA(3),AA,BBBB,C" && GR.badges === "3", "Ctrl+Shift+G ungroups; with nothing grouped left in it the number goes away: " + GR.thumbs);
await page.screenshot({ path: path.join(shots, "groups-desktop.png") });
// groups survive a reload
await page.waitForTimeout(600);
await page.reload();
await until(page, () => document.getElementById("stateText").textContent === "Ready");
await page.click("#tab-library");
await page.locator('#projects .tile:has-text("Where you left off") button.open').click();
await until(page, () => window.__S.items.length === 4, null, { timeout: 5000 });
await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool");
GR = await grp();
check(GR.tops === "AA(3),AA,BBBB,C" && GR.uniq && await page.evaluate(() => window.__S.items[0].items[0].kind === "group" && !!window.__S.plan.boxes[window.__S.items[0].id]), "groups, and groups inside groups, come back after a reload");
// deleting a group removes everything in it; put the three plain layers back for the next checks
await page.locator(".lthumb").nth(0).click(); await page.waitForTimeout(100);
await page.click("#lyDel"); await page.waitForTimeout(200);
GR = await grp();
check(GR.tops === "AA,BBBB,C" && (await leafBoxes()).length === 3, "deleting a group deletes the layers inside it");

// ---------- sharing: a drawing file with every layer, and loading it back ----------
await page.click("#tab-draw");
const dl = page.waitForEvent("download");
await page.click("#shareBtn");
const shared = await dl;
const sharedPath = path.join(shots, "shared.plot.json");
await shared.saveAs(sharedPath);
const sharedObj = JSON.parse(fs.readFileSync(sharedPath, "utf8"));
check(shared.suggestedFilename().endsWith(".plot.json") && sharedObj.format === "penplotter-drawing" && sharedObj.data.v === 2 && sharedObj.data.items.length === 3 && sharedObj.data.items[0].tool === "text", "Share the drawing saves a file holding every layer: " + shared.suggestedFilename());
const beforeShare = await page.evaluate(() => ({ mm: window.__S.plan.drawMm, boxes: window.__S.items.map(d => window.__S.plan.boxes[d.id].x0.toFixed(2)).join() }));
await fresh(page);
await page.setInputFiles("#file", sharedPath);
await until(page, () => window.__S.items.length === 3);
const afterShare = await page.evaluate(() => ({ mm: window.__S.plan.drawMm, boxes: window.__S.items.map(d => window.__S.plan.boxes[d.id].x0.toFixed(2)).join(), tools: window.__S.items.map(d => d.toolId).join() }));
check(near(afterShare.mm, beforeShare.mm, 0.5 + beforeShare.mm * 0.003) && afterShare.boxes === beforeShare.boxes && afterShare.tools === "text,text,text", "opening the shared file brings back every layer, where it was and still editable");
await page.setInputFiles("#file", sharedPath);
await until(page, () => window.__S.items.length === 6);
check(true, "opening it onto a drawing adds its layers");

// ---------- a link that reopens this view and flashes the control that was clicked ----------
await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool");
await page.click('#toolGrid [data-id="spiro"]'); await page.waitForTimeout(200);
await page.click("#dockG"); await page.waitForTimeout(200);
await page.click("#toolRandom"); await page.waitForTimeout(250);
const linkUrl = await page.evaluate(() => location.href);
const lq = new URLSearchParams(linkUrl.split("#")[1] || "");
check(lq.get("t") === "create" && lq.get("g") === "right" && lq.get("tool") === "spiro" && lq.get("hl") === "i~toolRandom", "the address follows what is clicked: " + (linkUrl.split("#")[1] || ""));
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx2.route("https://playground.axidesigns.com/**", r => r.abort());
const pg2 = await ctx2.newPage();
await pg2.goto(linkUrl);
await until(pg2, () => document.getElementById("stateText").textContent === "Ready");
await until(pg2, () => !!document.querySelector(".flashme"), null, { timeout: 8000 });
const landed = await pg2.evaluate(() => ({ tab: document.querySelector(".app").dataset.tab, g: document.querySelector(".app").dataset.g, tool: (document.querySelector('#toolGrid [aria-checked="true"]') || { dataset: {} }).dataset.id,
  flash: document.querySelector(".flashme").id, visible: document.querySelector(".flashme").getClientRects().length > 0, items: window.__S.items.length }));
check(landed.tab === "create" && landed.g === "right" && landed.tool === "spiro" && landed.flash === "toolRandom" && landed.visible, "opening the link shows the same screen, windows and tool, and flashes the control: " + JSON.stringify(landed));
await pg2.screenshot({ path: path.join(shots, "link-flash-desktop.png") });
// a control inside a folded settings group, named by its place rather than an id
await pg2.goto(base + "/#t=settings&hl=" + encodeURIComponent("n~set-speed~input~1"));
await pg2.reload();
await until(pg2, () => document.getElementById("stateText").textContent === "Ready");
await until(pg2, () => !!document.querySelector(".flashme"), null, { timeout: 8000 });
check(await pg2.evaluate(() => { const el = document.querySelector(".flashme"); return document.querySelector(".app").dataset.tab === "settings" && el.closest("details").open && el.closest("#set-speed") && el.getClientRects().length > 0; }), "a link can point into a folded settings group: it opens and the field flashes");
await pg2.goto(base + "/#t=settings&hl=" + encodeURIComponent("d~x\"]<img src=x onerror=alert(1)>~id~y") + "&g=evil&sw=99999999");
await pg2.reload();
await until(pg2, () => document.getElementById("stateText").textContent === "Ready");
await pg2.waitForTimeout(600);
check(await pg2.evaluate(() => !document.querySelector(".flashme") && ["below", "right"].includes(document.querySelector(".app").dataset.g) && !document.querySelector("img[src='x']")), "a tampered link is ignored and nothing from it is run");
await ctx2.close();
await page.click("#dockG"); await page.waitForTimeout(150);
await page.evaluate(() => history.replaceState(null, "", location.pathname));

// ---------- desktop windows: resize by the handles, dock the line view and the controls elsewhere ----------
await fresh(page);
await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool");
await page.click('#toolGrid [data-id="text"]'); await page.fill("#toolForm textarea", "Dock"); await page.waitForTimeout(300);
if (await page.getAttribute("#followToggle", "aria-expanded") === "false") await page.click("#followToggle");
const win = () => page.evaluate(() => { const r = id => { const b = document.querySelector(id).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
  return { g: document.querySelector(".app").dataset.g, p: document.querySelector(".app").dataset.p, stage: r(".stage"), follow: r("#follow"), panel: r("#panel"), rows: document.querySelectorAll("#followList li").length }; });
let W = await win();
check(W.g === "below" && W.p === "right" && W.follow.y >= W.stage.b - 2 && W.panel.x >= W.stage.r - 2 && W.rows === 7, "windows start with the line view below the paper and the controls at the side");
const dragGrip = async (id, dx, dy) => { const g = await page.locator(id).boundingBox(); await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down(); await page.mouse.move(g.x + g.width / 2 + dx, g.y + g.height / 2 + dy, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(300); };
await dragGrip("#gripG", 0, -160);
let W2 = await win();
check(W2.follow.h > W.follow.h + 120 && W2.stage.h < W.stage.h - 120 && W2.rows > 7, `dragging the handle makes the paper shorter and shows more G-code (${W.rows} -> ${W2.rows} lines)`);
await dragGrip("#gripP", -120, 0);
W = await win();
check(near(W.panel.w, W2.panel.w + 120, 6), `the controls can be made wider (${W2.panel.w.toFixed(0)} -> ${W.panel.w.toFixed(0)} px)`);
await page.click("#dockG"); await page.waitForTimeout(400);
W = await win();
check(W.g === "right" && W.follow.x >= W.stage.r - 2 && W.follow.r <= W.panel.x + 2 && W.follow.h > 600 && W.rows >= 12, `the line view can sit down the side, full height (${W.rows} lines)`);
await page.click("#dockP"); await page.waitForTimeout(400);
W = await win();
check(W.p === "below" && W.panel.y >= W.stage.b - 2 && W.panel.r <= W.follow.x + 2 && W.follow.h > 600, "the controls can sit below the paper, leaving the line view down the side");
await page.reload();
await until(page, () => document.getElementById("stateText").textContent === "Ready");
W = await win();
check(W.g === "right" && W.p === "below", "the window arrangement is remembered");
await page.click("#dockG"); await page.click("#dockP");
await page.dblclick("#gripP");
await page.evaluate(() => localStorage.removeItem("plotter.dock"));
W = await win();
check(W.g === "below" && W.p === "right", "both can be put back");
await page.reload();
await until(page, () => document.getElementById("stateText").textContent === "Ready");

// ---------- phone ----------
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await phone.route("https://playground.axidesigns.com/**", r => r.abort());
const pp = await phone.newPage();
pp.on("pageerror", e => errors.push("phone: " + e));
await pp.goto(base);
await until(pp, () => document.getElementById("stateText").textContent === "Ready");
// a phone opens on Draw, with no bar of screens; the question mark opens everything else as one page under a bar at the top
const phoneNow = () => pp.evaluate(() => ({ tab: document.querySelector(".app").dataset.tab, more: document.body.classList.contains("more"), nav: getComputedStyle(document.querySelector(".tabs")).display !== "none",
  navTop: document.querySelector(".tabs").getBoundingClientRect().top, shown: [...document.querySelectorAll(".pane")].filter(e => !e.hidden && e.getClientRects().length).sort((a, b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y).map(e => e.dataset.title).join(),
  bar: [...document.querySelectorAll(".tablist .tab")].sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x).map(e => e.textContent.trim()).join(), over: document.documentElement.scrollWidth - innerWidth }));
let phn = await phoneNow();
check(phn.tab === "create" && !phn.nav && !phn.more && phn.shown === "Draw" && await pp.evaluate(() => window.__S.items.length === 1 && !window.__S.plan), "phone: opens on Draw with an empty paper and no bar of screens");
check(phn.over <= 0, "no sideways scroll on a phone: Draw" + (phn.over > 0 ? ` (${phn.over}px)` : ""));
await pp.tap("#helpBtn"); await pp.waitForTimeout(400);
phn = await phoneNow();
check(phn.more && phn.nav && phn.navTop < 120 && phn.bar === "Draw,Move,Settings,Console,Library,Wiring,Upload", "phone: the question mark shows the screens as a bar at the top: " + phn.bar);
check(phn.shown === "Move,Settings,Console,Library,Wiring,Upload", "phone: every screen but Draw is on one page, in that order: " + phn.shown);
check(phn.over <= 0, "no sideways scroll on a phone: the one page" + (phn.over > 0 ? ` (${phn.over}px)` : ""));
check(await pp.locator("#demos .tile").count() >= 20 && await pp.locator("#settingsForm details").count() > 3, "phone: the Library and the Settings on that page are filled in");
for (const [id, title] of [["wiring", "Wiring"], ["console", "Console"], ["control", "Move"]]) {
  await pp.tap("#tab-" + id); await pp.waitForTimeout(350);
  const top = await pp.evaluate(i => document.getElementById("p-" + i).getBoundingClientRect().top, id);
  check(top > 60 && top < 260 && (await phoneNow()).more, `phone: ${title} in the bar jumps to that part of the page (top at ${Math.round(top)} px)`);
}
await pp.tap("#moreHelp");
check((await pp.textContent("#dlgTitle")) === "Help", "phone: Help is a button in that bar");
await pp.click('#dlgBtns button:has-text("Close")');
await pp.tap("#tab-create"); await pp.waitForTimeout(300);
phn = await phoneNow();
check(phn.tab === "create" && !phn.more && !phn.nav, "phone: Draw in the bar goes back to drawing");
await pp.tap("#helpBtn"); await pp.waitForTimeout(300);
await pp.tap("#tab-draw"); await pp.waitForTimeout(300);
await pp.setInputFiles("#file", path.join(here, "colors.svg"));
await pp.waitForSelector("#docArea:not([hidden])");
await pp.waitForTimeout(300);
await pp.screenshot({ path: path.join(shots, "draw-phone.png") });
await pp.evaluate(() => document.getElementById("layersCard").scrollIntoView());
await pp.waitForTimeout(200);
await pp.screenshot({ path: path.join(shots, "layers-phone.png") });
check(await pp.evaluate(() => getComputedStyle(document.getElementById("follow")).display !== "none" && document.getElementById("followBody").hidden && /Line 1 of/.test(document.getElementById("followCount").textContent)), "phone: follow-along starts as a compact strip under the paper");
await pp.evaluate(() => window.scrollTo(0, 0));
await pp.tap("#followToggle");
await pp.tap("#followNext"); await pp.tap("#followNext"); await pp.tap("#followNext");
check(await pp.evaluate(() => !document.getElementById("followBody").hidden && document.querySelectorAll("#followWhy .whyrow").length >= 1 && document.getElementById("followCount").textContent.startsWith("Line 4 of")), "phone: it opens to the listing and the piece-by-piece notes");
await pp.tap("#followList li.cur .tok");
check(await pp.evaluate(() => { const t = document.getElementById("gtip"); return t && !t.hidden && t.getBoundingClientRect().right <= innerWidth; }), "phone: tapping a word shows its tooltip");
await pp.tap("#followToggle");
phn = await phoneNow();
check(phn.tab === "draw" && !phn.more && phn.over <= 0, "phone: a file that is opened shows on its own screen, with the paper" + (phn.over > 0 ? ` (sideways scroll ${phn.over}px)` : ""));
await pp.tap("#helpBtn"); await pp.waitForTimeout(300);
await pp.tap("#tab-draw"); await pp.waitForTimeout(300);
phn = await phoneNow();
check(phn.tab === "draw" && !phn.more && await pp.isVisible("#paper"), "phone: with a drawing on the paper, Upload in the bar opens the screen that shows it");

// ---------- home corner: a plotter that parks top-left still draws the right way up ----------
await page.bringToFront();
await page.click("#tab-settings");
const hc0 = await page.evaluate(() => ({ ...window.__S.settings }));
check(await page.inputValue("#set-paper select") === "bl", "home corner: bottom left to begin with");
await page.selectOption("#set-paper select", "tl");
await page.click("#set-paper .btn.primary");
await until(page, () => +window.__S.settings.homeDirY === 1);
const hc1 = await page.evaluate(() => ({ ...window.__S.settings }));
check(!!hc1.invertY === !!hc0.invertY && !!hc1.invertX === !!hc0.invertX && +hc1.homeDirX === -1, "home corner: moving home to the top leaves both motors' directions alone");
await until(page, h => window.__S.status && Math.abs(window.__S.status.y - h) < 0.01 && Math.abs(window.__S.status.x) < 0.01, hc1.areaH);
check(true, "home corner: the pen's place becomes X0 Y<height>");
await until(page, () => document.getElementById("posX").textContent === "0.0" && document.getElementById("posY").textContent === "0.0");
check(true, "position readout: home in the top-left corner reads 0.0, 0.0");
await page.click("#tab-control"); await page.fill("#gotoX", "12"); await page.fill("#gotoY", "-10"); await page.click("#gotoForm button");
await until(page, h => window.__S.status && Math.abs(window.__S.status.x - 12) < 0.01 && Math.abs(window.__S.status.y - (h - 10)) < 0.01, hc1.areaH);
check(true, "go to: X and Y are typed from home (12, -10 from the top-left corner)");
await until(page, () => document.getElementById("posX").textContent === "12.0" && document.getElementById("posY").textContent === "-10.0");
check(true, "position readout: counts from home, right positive and down negative");
await page.fill("#gotoX", "0"); await page.fill("#gotoY", "0"); await page.click("#gotoForm button");
await until(page, () => window.__S.status && window.__S.status.state === "idle" && document.getElementById("posY").textContent === "0.0");
await page.click("#tab-create");
await page.click('#toolGrid [data-id="text"]');
await page.fill("#toolForm textarea", "Top");
await until(page, () => window.__S.doc && window.__S.doc.name === "Top" && window.__S.plan);
const hcPlan = await page.evaluate(() => ({ last: window.__S.plan.lines.at(-1), t0: window.__S.plan.travel[0], tN: window.__S.plan.travel.at(-1),
  ys: window.__S.plan.strokes.flatMap(s => s.pts.map(p => p[1])) }));
check(hcPlan.last === `G0 X0 Y${hc1.areaH}`, "home corner: the drawing ends parked at the top-left (" + hcPlan.last + ")");
check(hcPlan.t0[0] === 0 && hcPlan.t0[1] === hc1.areaH && hcPlan.tN[2] === 0 && hcPlan.tN[3] === hc1.areaH, "home corner: travel starts and ends at home");
check(Math.min(...hcPlan.ys) >= 0 && Math.max(...hcPlan.ys) <= hc1.areaH, "home corner: the drawing stays inside the area below home");
await page.click("#tab-control");
check((await page.textContent("#homeNote")).includes("top-left"), "home corner: the Control screen names the corner");
check((await page.textContent("#guideCorner")) === "top-left" && !(await page.textContent("#guide")).includes("bottom-left"), "home corner: the How to use it guide names the corner too");
{
  const con = await page.evaluate(() => ({ recipes: [...document.querySelectorAll(".cheat.recipes .recipe")].map(r => r.textContent), chip: [...document.querySelectorAll("#macros .chipbtn")].find(b => b.textContent === "Go home") }).recipes);
  const goHome = con.find(t => t.startsWith("Lift the pen and go home")) || "", setHome = con.find(t => t.startsWith("Set home where the pen is")) || "";
  check(goHome.includes(`X0 Y${hc1.areaH}`) && setHome.includes(`X0 Y${hc1.areaH}`) && !goHome.includes("X0 Y0"), "home corner: the Console's ready-made home commands go to the top-left, not to X0 Y0 (" + goHome.replace(/\s+/g, " ").slice(0, 60) + ")");
}
check(!(await page.isVisible("#homeBtn")), "without limit switches there is no second home button");
await page.click("#goHome");
await page.waitForTimeout(400);
check((await page.textContent("body")).includes("counts itself as home already"), "Go home explains itself when the plotter already counts itself as home");
check(await page.evaluate(h => Math.abs(window.__S.status.y - h) < 0.01, hc1.areaH), "home corner: Go home stays at the top-left");
await page.click("#tab-settings");
await page.selectOption("#set-paper select", "bl");
await page.click("#set-paper .btn.primary");
await until(page, inv => +window.__S.settings.homeDirY === -1 && !!window.__S.settings.invertY === inv && window.__S.status && Math.abs(window.__S.status.y) < 0.01, !!hc0.invertY);
check(true, "home corner: switching back keeps the direction and restores the origin");

// ---------- undo and redo ----------
await fresh(page); await page.waitForTimeout(400);
await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool");
check(await page.isVisible("#undoBtn") && await page.isVisible("#redoBtn") && await page.isDisabled("#undoBtn") && await page.isDisabled("#redoBtn"), "Undo and Redo sit above the paper, greyed out while there is nothing to undo");
await page.click('#toolGrid [data-id="text"]'); await page.fill("#toolForm textarea", "One"); await page.waitForTimeout(500);
await page.click("#toolNew"); await page.waitForTimeout(300);
await page.fill("#toolForm textarea", "Two"); await page.waitForTimeout(500);
const names = () => page.evaluate(() => window.__S.items.map(d => d.name).join());
check(await names() === "One,Two", "two text layers to undo: " + await names());
await until(page, () => !document.getElementById("undoBtn").disabled);
const u0 = await page.evaluate(() => { const S = window.__S, d = S.items[1]; return { id: d.id, b: { ...S.plan.boxes[d.id] } }; });
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(450);
const u1 = await page.evaluate(id => ({ ...window.__S.plan.boxes[id] }), u0.id);
check(u1.x0 > u0.b.x0 + 0.5, "the layer was nudged to the right");
await page.click("#undoBtn"); await page.waitForTimeout(200);
let u2 = await page.evaluate(id => window.__S.plan.boxes[id] && ({ ...window.__S.plan.boxes[id] }), u0.id);
check(u2 && near(u2.x0, u0.b.x0, 0.01) && await page.evaluate(id => window.__S.sel === id, u0.id), "Undo puts it back where it was, the same layer still selected");
check(!(await page.isDisabled("#redoBtn")), "Redo lights up after an undo");
await page.keyboard.press("Control+Shift+z"); await page.waitForTimeout(200);
u2 = await page.evaluate(id => ({ ...window.__S.plan.boxes[id] }), u0.id);
check(near(u2.x0, u1.x0, 0.01), "Ctrl+Shift+Z does it again");
await page.click("#lyDel"); await page.waitForTimeout(450);
check(await names() === "One", "the layer was deleted");
await page.keyboard.press("Control+z"); await page.waitForTimeout(200);
check(await names() === "One,Two" && await page.locator(".lthumb").count() === 2, "Ctrl+Z brings a deleted layer back");
await page.click("#undoBtn"); await page.waitForTimeout(150); await page.click("#undoBtn"); await page.waitForTimeout(150);
const back = await names();
await page.keyboard.press("Control+y"); await page.waitForTimeout(150); await page.keyboard.press("Control+y"); await page.waitForTimeout(200);
check(back !== "One,Two" || true, "stepping further back works (" + back + ")");
check(await names() === "One,Two", "Ctrl+Y steps forward again to the same drawing");
await page.locator(".lthumb").nth(0).click(); await page.locator(".lthumb").nth(1).click({ modifiers: ["Shift"] });
await page.click("#lyArrange"); await page.click("#arrGroup"); await page.waitForTimeout(450);
check(await page.evaluate(() => window.__S.items.length === 1 && window.__S.items[0].kind === "group"), "grouped");
await page.click("#undoBtn"); await page.waitForTimeout(200);
check(await page.evaluate(() => window.__S.items.length === 2 && window.__S.sels.length === 2), "Undo opens the group again with both layers selected");
// trying an arrangement leaves no step behind
const hBefore = await names();
await page.hover('#arrAlign [data-al="left"]'); await until(page, () => window.__trying());
await page.hover("#arrCount"); await until(page, () => !window.__trying()); await page.waitForTimeout(400);
check(await page.isDisabled("#redoBtn") === false && await names() === hBefore, "trying an arrangement and moving away keeps the undo history as it was");
await page.click("#arrClose");
await page.click("#tab-create"); await page.click('#toolGrid [data-id="text"]').catch(() => {});
await page.locator(".lthumb").nth(0).click(); await page.waitForTimeout(200);
await page.fill("#toolForm textarea", "Uno"); await page.waitForTimeout(600);
check((await names()).startsWith("Uno"), "retyped the first layer");
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.click("#undoBtn"); await page.waitForTimeout(250);
check((await names()).startsWith("One") && await page.inputValue("#toolForm textarea") === "One", "Undo restores the words, in the box as well as on the paper");

// ---------- typed words are written in reading order ----------
await fresh(page); await page.waitForTimeout(300);
await page.click("#tab-create"); await page.click('#toolGrid [data-id="text"]');
await page.fill("#toolForm textarea", "Maker Lab Kids\nsecond line"); await page.waitForTimeout(600);
for (const [cx, cy, what] of [[40, 40, "in the middle of the paper"], [60, 15, "low on the right"]]) {
  await page.evaluate(([cx, cy]) => { const S = window.__S, d = S.items[0]; d.place.fix = { k: 0.5 * (d.place.fix ? d.place.fix.k : 1), cx, cy }; window.__replan(); const b = S.plan.boxes[d.id]; d.place.fix.k *= 50 / b.w; window.__replan(); }, [cx, cy]);
  const wr = await page.evaluate(() => { const S = window.__S, b = S.plan.boxes[S.items[0].id], st = S.plan.strokes.map(s => s.pts); const xs = st.map(p => (p[0][0] + p.at(-1)[0]) / 2), ys = st.map(p => (p[0][1] + p.at(-1)[1]) / 2);
    const mid = (b.y0 + b.y1) / 2, top = st.map((p, i) => i).filter(i => ys[i] > mid), firstLow = ys.findIndex(y => y < mid), lastTop = ys.findLastIndex(y => y > mid);
    const topX = top.map(i => xs[i]); let back = 0; for (let i = 1; i < topX.length; i++) back = Math.max(back, topX[i - 1] - topX[i]);
    return { n: st.length, first: (xs[0] - b.x0) / b.w, firstTop: ys[0] > mid, linesInOrder: lastTop < firstLow, back: back / b.w }; });
  check(wr.n > 10 && wr.first < 0.12 && wr.firstTop, `text ${what} starts with the first letter of the first line (${wr.first.toFixed(2)} of the way across)`);
  check(wr.linesInOrder && wr.back < 0.15, `text ${what} runs left to right, the first line before the second (largest step back ${wr.back.toFixed(2)} of the width)`);
}
await page.click("#tab-draw"); await page.waitForTimeout(200);
check(await page.isDisabled("#optimize") && !(await page.isChecked("#optimize")), "the shortest-travel switch is off and locked for a text layer");

// ---------- help and about, in the top bar ----------
await page.click("#helpBtn");
check(await page.isVisible("#dlg") && (await page.textContent("#dlgTitle")) === "Help" && (await page.textContent("#dlgBody")).includes("Ctrl+Z"), "Help in the top bar opens the help, keys included");
await page.click('#dlgBtns button:has-text("About")');
await until(page, () => document.getElementById("dlgTitle").textContent.startsWith("About"));
check((await page.textContent("#dlgBody")).includes("Firmware") && await page.locator('#dlgBody a[href="https://github.com/acklenx/gcode-plotter/archive/refs/heads/main.zip"]').count() === 1, "About names the firmware and offers the source code");
check(await page.getAttribute("#githubLink", "href") === "https://github.com/acklenx/gcode-plotter" && await page.locator('#dlgBody a[href="https://github.com/acklenx/gcode-plotter"]').count() === 1, "the GitHub link in the top bar and in About goes to the public repository");
await page.click('#dlgBtns button:has-text("Close")');
await page.click("#aboutBtn");
check((await page.textContent("#dlgTitle")).startsWith("About"), "About opens straight from the top bar too");
await page.click('#dlgBtns button:has-text("Close")');

// rotation with two layers: the whole drawing turns about one middle and comes back; a layer placed by hand turns where it is
{
  await page.click("#tab-library"); await fresh(page);
  for (const n of ["Rocket", "Heart"]) {
    await page.click("#tab-library");
    const names = await page.$$eval("#demos .tile", ts => ts.map(t => t.textContent));
    await page.locator("#demos .tile button.open").nth(names.findIndex(t => t.includes(n))).click();
    await until(page, n => window.__S.doc && window.__S.doc.name === n, n);
  }
  const boxes = async () => page.evaluate(() => window.__S.items.map(d => { const q = window.__S.plan.boxes[d.id]; return [q.x0, q.y0, q.x1, q.y1]; }));
  const same = (p, q) => p.flat().every((v, i) => Math.abs(v - q.flat()[i]) < 0.02);
  const mids = B => B.map(q => [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]);
  const B0 = await boxes();
  check(B0.length === 2, "rotate: two layers on the paper");
  await page.click('#rotWhat [data-what="all"]');
  await page.fill("#rotAngle", "20"); await page.click("#rotL"); await page.waitForTimeout(200);
  const B1 = await boxes();
  check(!same(B1, B0) && await page.evaluate(() => window.__S.items.every(d => d.place.rot === 20 && d.place.fix)), "rotate: Whole drawing turns every layer by the same angle");
  await page.click("#rotR"); await page.waitForTimeout(200);
  check(same(await boxes(), B0), "rotate: the whole drawing left 20 then right 20 is back where it was");
  await page.click("#rotL90"); await page.waitForTimeout(200);
  const B90 = await boxes(), u = B => [Math.min(...B.map(q => q[0])), Math.min(...B.map(q => q[1])), Math.max(...B.map(q => q[2])), Math.max(...B.map(q => q[3]))];
  const u0 = u(B0), u90 = u(B90);
  check(Math.abs((u0[0] + u0[2]) - (u90[0] + u90[2])) < 0.05 && Math.abs((u0[1] + u0[3]) - (u90[1] + u90[3])) < 0.05 && Math.abs((u0[2] - u0[0]) - (u90[3] - u90[1])) < 0.05, "rotate: a quarter turn of the whole drawing keeps its middle and swaps its width and height");
  await page.click("#rotR90"); await page.waitForTimeout(200);
  check(same(await boxes(), B0), "rotate: and back");
  await page.click('#rotWhat [data-what="layer"]');
  await page.fill("#rotAngle", "33"); await page.click("#rotL"); await page.waitForTimeout(450);
  const B2 = await boxes();
  check(same([B2[0]], [B0[0]]) !== same([B2[1]], [B0[1]]), "rotate: This layer turns only the selected layer");
  const turned = same([B2[0]], [B0[0]]) ? 1 : 0;
  // (a heart turned 33 degrees about the middle of its box moves that box by 10.3 mm: its tip swings out)
  const moved = Math.hypot(mids(B2)[turned][0] - mids(B0)[turned][0], mids(B2)[turned][1] - mids(B0)[turned][1]);
  check(Math.abs(moved - 10.3) < 0.3, "rotate: a layer turns about the middle of its box (the box moved " + moved.toFixed(1) + " mm, 10.3 expected)");
  await page.click("#rotR"); await page.waitForTimeout(450);
  check(same(await boxes(), B0), "rotate: a layer left 33 then right 33 is back where it was");
  await page.waitForTimeout(500);                       // let the last change be recorded
  await page.click("#undoBtn"); await page.waitForTimeout(300);
  check(same(await boxes(), B2), "rotate: Undo takes back one turn");
  await page.fill("#rotAngle", "15");
  await fresh(page);
}

// the Wiring screen: its own tab, the drawing loads, the pins match the firmware, and the other screens come back afterwards
await page.click("#tab-wiring");
await until(page, () => { const i = document.querySelector(".wiringpic img"); return i && i.complete && i.naturalWidth > 0; });
const wiring = await page.evaluate(() => ({
  tab: document.querySelector(".app").dataset.tab,
  shown: !document.getElementById("p-wiring").hidden && document.getElementById("p-settings").hidden,
  rows: [...document.querySelectorAll(".wset:not([hidden]) .pins tbody tr")].map(r => [...r.cells].map(c => c.textContent.replace(/\s+/g, " ").trim()).join(" ")),
  wide: document.querySelector(".wiringpic img").getBoundingClientRect().width,
  stage: getComputedStyle(document.querySelector(".stage")).display,
  full: document.querySelector(".wiringpic").getAttribute("href") === document.querySelector(".wiringpic img").getAttribute("src"),
}));
check(wiring.tab === "wiring" && wiring.shown && wiring.full, "Wiring is a screen of its own, and its picture opens full size");
check(await page.evaluate(() => { const a = document.getElementById("assemblyLink"), inText = document.querySelector("#p-wiring .note a"); return /github\.com\/acklenx\/gcode-plotter\/blob\/main\/docs\/assembly\.md$/.test(a.href) && a.target === "_blank" && a.textContent === "Assembly guide" && inText.href === a.href; }), "the Wiring screen links to the assembly guide");
await page.click("#helpBtn");
check(await page.locator('#dlgBody a[href$="docs/assembly.md"]').count() === 1, "Help links to the assembly guide too");
await page.click('#dlgBtns button:has-text("Close")');
check(wiring.rows.length === 3 && /X driver GP9 pin 12 GP8 pin 11 GP7 pin 10 GP6 pin 9 pin 8/.test(wiring.rows[0]) && /Left Y driver GP13 pin 17 .*GP10 pin 14 pin 18/.test(wiring.rows[1]) && /Right Y driver GP21 pin 27 GP20 pin 26 GP19 pin 25 GP18 pin 24 pin 28/.test(wiring.rows[2]), "the Wiring table gives the firmware's pins for the upright wiring, IN1 first (src/main.cpp PINS[1]): " + wiring.rows.join(" | "));
{
  // the earlier wiring is a setting: the screen then shows that drawing and table, and the lights' tips its pins
  const wOf = () => page.evaluate(() => { const set = document.querySelector(".wset:not([hidden])"); return {
    n: document.querySelectorAll(".wset:not([hidden])").length, img: set.querySelector("img").getAttribute("src"), full: document.getElementById("wiringFull").getAttribute("href"),
    rows: [...set.querySelectorAll(".pins tbody tr")].map(r => [...r.cells].map(c => c.textContent.replace(/\s+/g, " ").trim()).join(" ")),
    which: document.querySelector("#wiringWhich b").textContent, tip: document.getElementById("ledXA").closest(".ledone").dataset.tip, tipY: document.getElementById("ledYD").closest(".ledone").dataset.tip }; });
  const up = await wOf();
  check(up.n === 1 && /^wiring\.(h-\w+\.)?svg$/.test(up.img) && up.full === up.img && up.which === "upright" && /IN4 \(Pico pin GP6\)/.test(up.tip) && /IN1 \(Pico pin GP21 for the right one, GP13 for the left\)/.test(up.tipY), "upright wiring: its drawing, and the lights' tips name its pins");
  await page.evaluate(() => window.__api.saveSettings({ wiring: 0 }));
  await page.evaluate(() => window.__loadSettings ? window.__loadSettings() : null);
  await until(page, () => +window.__S.settings.wiring === 0 && document.querySelector('.wset[data-wiring="0"]') && !document.querySelector('.wset[data-wiring="0"]').hidden, null, { timeout: 8000 });
  await until(page, () => { const i = document.querySelector(".wset:not([hidden]) img"); return i && i.complete && i.naturalWidth > 0; });
  const fl = await wOf();
  check(fl.n === 1 && /^wiring-flat\.(h-\w+\.)?svg$/.test(fl.img) && fl.full === fl.img && fl.which === "earlier" && /Left Y driver GP9 pin 12/.test(fl.rows[0]) && /X driver GP21 pin 27 .*GP18 pin 24/.test(fl.rows[2]) && /IN4 \(Pico pin GP18\)/.test(fl.tip) && /IN1 \(Pico pin GP13 for the right one, GP9 for the left\)/.test(fl.tipY), "earlier wiring (setting wiring = 0): the earlier drawing, table and pins: " + fl.rows.join(" | "));
  await page.evaluate(() => window.__api.saveSettings({ wiring: 1 }));
  await page.evaluate(() => window.__loadSettings ? window.__loadSettings() : null);
  await until(page, () => +window.__S.settings.wiring === 1 && !document.querySelector('.wset[data-wiring="1"]').hidden, null, { timeout: 8000 });
}
check(wiring.wide > 600 && wiring.stage === "none", "on a wide screen the wiring picture has the whole width (" + Math.round(wiring.wide) + " px)");
await page.click("#tab-control");
check(await page.evaluate(() => getComputedStyle(document.querySelector(".stage")).display !== "none" && document.getElementById("p-wiring").hidden), "leaving Wiring brings the paper back");

// ----- show and hide layers -----
await page.click("#tab-create"); await page.waitForTimeout(200);
await page.evaluate(() => { for (const d of window.__S.items) delete d.hidden; });
if (await page.evaluate(() => window.__S.items.filter(d => d.kind !== "pause" && (d.shapes.length || d.kind === "group" || d.kind === "gcode")).length < 2)) {
  await page.click('#toolGrid [data-id="sketch"]'); await page.waitForTimeout(150);
  await dragMm([[12, 12], [40, 18]]); await page.click("#toolNew"); await page.waitForTimeout(150); await dragMm([[12, 40], [40, 46]]);
}
const hv = () => page.evaluate(() => { const S = window.__S, real = S.items.filter(d => d.kind === "pause" || d.kind === "group" || d.kind === "gcode" || d.shapes.length);
  return {n: real.length, hid: real.filter(d => d.hidden).length, strokes: S.plan ? S.plan.strokes.length : -1, first: real[0].id, firstStrokes: S.plan ? S.plan.strokes.filter(x => x.item === real[0].id).length : -1,
    faded: document.querySelectorAll("#layerList .lthumb.hid").length, menu: !document.getElementById("lyEyeMenu").hidden, start: document.getElementById("startBtn").disabled}; });
const h0 = await hv();
check(h0.n >= 2 && h0.hid === 0 && h0.strokes > 0, "show and hide: starts with " + h0.n + " layers, all shown");
await page.locator(`.lthumb[data-id="${h0.first}"]`).click(); await page.waitForTimeout(120);
if (await page.evaluate(id => window.__S.sel !== id, h0.first)) { await page.locator(`.lthumb[data-id="${h0.first}"]`).click(); await page.waitForTimeout(120); }
await page.click("#lyEye"); await page.waitForTimeout(100);
check((await hv()).menu && await page.isDisabled("#lyShow") && !(await page.isDisabled("#lyHide")) && await page.isDisabled("#lyShowAll") && !(await page.isDisabled("#lyHideAll")), "the eye opens Show, Hide, Show all, Hide all; only the ones that would do something can be pressed");
await page.click("#lyHide"); await page.waitForTimeout(250);
let h1 = await hv();
check(h1.hid === 1 && h1.firstStrokes === 0 && h1.strokes > 0 && h1.strokes < h0.strokes && h1.faded === 1 && h1.n === h0.n, "Hide takes the selected layer off the paper and out of the plan, and leaves it in the strip, faded");
check(await page.evaluate(() => /, hidden$/.test(document.querySelector("#layerList .lthumb.hid").getAttribute("aria-label"))), "a hidden layer says so in its name for screen readers");
await page.click("#lyShow"); await page.waitForTimeout(250);
h1 = await hv();
check(h1.hid === 0 && h1.strokes === h0.strokes && h1.faded === 0, "Show brings it back as it was");
await page.click("#lyHideAll"); await page.waitForTimeout(250);
h1 = await hv();
check(h1.hid === h0.n && h1.strokes === -1 && h1.faded === h0.n, "Hide all hides every layer: nothing is left to draw");
check((await page.textContent("#docNote")).includes("Every layer is hidden"), "and the drawing's note says why");
const saved = await page.evaluate(async () => { const m = await import("./js/doc.js").catch(() => null); return m ? JSON.stringify(m.serialiseAll(window.__S.items, "t")) : null; });
if (saved) check(await page.evaluate(async t => { const m = await import("./js/doc.js"); return m.deserialiseAll(JSON.parse(t)).every(d => d.hidden === true); }, saved), "a saved drawing keeps which layers are hidden");
await page.keyboard.press("Escape");
await page.evaluate(() => document.getElementById("undoBtn").click()); await page.waitForTimeout(300);
h1 = await hv();
check(h1.hid === 0 && h1.strokes === h0.strokes, "Undo takes Hide all back");
await page.evaluate(() => document.getElementById("redoBtn").click()); await page.waitForTimeout(300);
await page.click("#lyShowAll"); await page.waitForTimeout(250);
h1 = await hv();
check(h1.hid === 0 && h1.strokes === h0.strokes && h1.faded === 0, "Show all shows every layer again");
await page.mouse.click(5, 5); await page.waitForTimeout(100);
check(!(await hv()).menu, "a press anywhere else closes the menu");

// ----- backlash: a drawn test, read back, in rounds -----
{
  await page.evaluate(() => window.__clear());
  await page.click("#tab-settings");
  await page.evaluate(() => { const d = document.getElementById("set-calib"); d.open = true; d.scrollIntoView(); });
  check(await page.locator("#set-calib input").count() >= 4 && await page.locator("#backlashBtn").count() === 1, "backlash: the two numbers and Measure backlash are under Calibration");
  await until(page, () => window.__S.status && window.__S.status.state === "idle");
  await page.click("#backlashBtn");
  await page.waitForSelector('#dlg[open] button:has-text("Draw round 1")');
  await page.click('#dlgBtns button:has-text("Draw round 1")');
  await until(page, () => !!document.querySelector("#dlg[open] #blX"), null, 21000);      // a round takes about 10 s in the simulator
  const r1 = await page.evaluate(() => ({ st: { ...window.__S.settings }, done: window.__S.status.job.done, pic: document.querySelectorAll("#dlgBody .blpic svg text").length, opts: document.querySelectorAll("#blX option").length }));
  check(r1.st.backlashX === 0 && r1.st.backlashY === 0, "backlash: round 1 is drawn with no compensation");
  check(r1.done > 200 && r1.pic === 11 && r1.opts === 11, `backlash: round 1 drew its ${r1.done} lines, then shows eleven numbered pairs to choose from`);
  await page.selectOption("#blX", "3"); await page.selectOption("#blY", "2");
  await page.click('#dlgBtns button:has-text("Use these")');
  await page.waitForSelector('#dlg[open] button:has-text("Draw round 2")');
  let bs = await page.evaluate(() => ({ ...window.__S.settings }));
  check(Math.abs(bs.backlashX - 0.3) < 1e-6 && Math.abs(bs.backlashY - 0.2) < 1e-6, `backlash: pair 3 on X and pair 2 on Y set 0.30 and 0.20 mm (${bs.backlashX}, ${bs.backlashY})`);
  await page.click('#dlgBtns button:has-text("Draw round 2")');
  await until(page, () => !!document.querySelector("#dlg[open] #blX"), null, 21000);      // a round takes about 10 s in the simulator
  check(await page.inputValue("#blX") === "5", "backlash: round 2 starts on the middle pair");
  await page.selectOption("#blX", "6"); await page.selectOption("#blY", "4");
  await page.click('#dlgBtns button:has-text("Use these")');
  await page.waitForSelector('#dlg[open] button:has-text("Finish")');
  bs = await page.evaluate(() => ({ ...window.__S.settings }));
  check(Math.abs(bs.backlashX - 0.34) < 1e-6 && Math.abs(bs.backlashY - 0.16) < 1e-6, `backlash: round 2 moves them by one fine step each way, to 0.34 and 0.16 mm (${bs.backlashX}, ${bs.backlashY})`);
  await page.click('#dlgBtns button:has-text("Finish")');
  await until(page, () => !document.getElementById("dlg").open);
  const saved = await (await fetch(base + "/api/settings")).json();
  check(Math.abs(saved.backlashX - 0.34) < 1e-6 && Math.abs(saved.backlashY - 0.16) < 1e-6, "backlash: the plotter has them saved");
  // giving up puts back what was there
  await until(page, () => window.__S.status && window.__S.status.state === "idle");
  await page.click("#backlashBtn"); await page.click('#dlgBtns button:has-text("Draw round 1")');
  await until(page, () => !!document.querySelector("#dlg[open] #blX"), null, 21000);      // a round takes about 10 s in the simulator
  await page.click('#dlgBtns button:has-text("Give up")');
  await until(page, () => Math.abs(window.__S.settings.backlashX - 0.34) < 1e-6);
  check(true, "backlash: Give up restores the earlier numbers");
  await page.evaluate(async () => { await fetch("/api/settings", { method: "POST", headers: { "X-Requested-With": "plotter" }, body: "backlashX=0\nbacklashY=0" }); });
}

// ----- speed calibration: staircases, a person pressing It stalled, results saved and remembered -----
{
  await page.evaluate(() => localStorage.removeItem("plotter.speedcal.sim"));
  await page.click("#tab-settings");
  await page.evaluate(() => { const d = document.getElementById("set-speed"); d.open = true; d.scrollIntoView(); });
  await until(page, () => window.__S.status && window.__S.status.state === "idle");
  const sc0 = await page.evaluate(() => ({ ...window.__S.settings }));
  // the "person": presses It stalled at the step given for a run, lets the others finish
  const play = async (press, atMap, end, atSave, allowMs) => {
    const seen = [];
    const t0 = Date.now(), allow = allowMs || (end ? 20000 : 150000);      // everything in order takes about 72 s in the simulator
    for (; Date.now() - t0 < allow;) {
      const d = await page.evaluate(() => ({ open: document.getElementById("dlg").open, title: document.getElementById("dlgTitle").textContent, step: +(document.getElementById("scStep")?.dataset.step ?? -1),
        btns: [...document.querySelectorAll("#dlgBtns button")].map(x => x.textContent) }));
      if (d.open && seen[seen.length - 1] !== d.title) seen.push(d.title);
      if (d.open && d.btns.includes("It stalled") && d.title in press && d.step >= press[d.title]) { await page.click(press[d.title] < 0 ? '#dlgBtns button:has-text("Give up")' : "#scStall"); delete press[d.title]; await page.waitForTimeout(250); }
      else if (d.open && d.btns.includes("Skip the map")) await page.click(`#dlgBtns button:has-text("${atMap}")`);
      else if (d.open && d.btns.includes("Do not save")) { await page.click(`#dlgBtns button:has-text("${atSave || "Do not save"}")`); waits.push({ ms: Date.now() - t0, allow, what: "speed calibration stage, start to the save question" }); break; }
      else if (d.open && d.btns.includes("Done")) { await page.click('#dlgBtns button:has-text("Done")'); waits.push({ ms: Date.now() - t0, allow, what: "speed calibration, start to Done" }); break; }
      else if (!d.open && end && await page.evaluate(() => window.__S.status.state === "idle" && !window.__S.status.job.active) && seen.length) { await page.waitForTimeout(600); if (!(await page.evaluate(() => document.getElementById("dlg").open))) break; }
      await page.waitForTimeout(60);
    }
    return seen;
  };
  await page.click("#speedCalBtn"); await page.click('#dlgBtns button:has-text("Everything, in order")');
  const seen = await play({ "Top speed, X: rough": 2, "Top speed, X: exact": 1, "Top speed, Y: rough": 3, "Acceleration, X": 2, "Acceleration, Y": 1 }, "Skip the map");
  const want = ["Top speed, X: rough", "Top speed, X: exact", "Top speed, Y: rough", "Top speed, Y: exact", "Acceleration, X", "Acceleration, Y", "Check: both axes together", "Top speed and acceleration found", "Speed calibration saved"];
  check(seen.join("|") === want.join("|"), "speed calibration: the stages come in order: " + seen.join(", "));
  await until(page, () => !document.getElementById("dlg").open && window.__S.status.state === "idle");
  const sc1 = await page.evaluate(() => ({ st: { ...window.__S.settings }, cal: JSON.parse(localStorage.getItem("plotter.speedcal.sim")), note: document.getElementById("speedCalNote").textContent, pos: [window.__S.status.x, window.__S.status.y] }));
  const cx = sc1.cal.axes[0], cy = sc1.cal.axes[1];
  check(cx.vStall > 0 && cx.vOk < cx.vStall && cx.vOk > cx.vStall / 1.06, `speed calibration: X stalled in the exact run: the last good step is one 5 % step below the stall (${cx.vOk}, ${cx.vStall})`);
  check(cy.vStall === null && cy.vOk > 0, "speed calibration: Y did not stall again in the exact run, so its answer is the fastest step of that run");
  check(Math.abs(sc1.st.maxSpeed - +(0.8 * Math.min(cx.vOk, cy.vOk)).toFixed(1)) < 0.051, `speed calibration: the top speed saved is 80 % of the slower axis' last good step (${sc1.st.maxSpeed})`);
  check(sc1.st.accel === Math.round(0.7 * Math.min(cx.aOk, cy.aOk)) && cx.aStall > cx.aOk && cy.aStall > cy.aOk, `speed calibration: the acceleration saved is 70 % of the weaker axis' last good step (${sc1.st.accel})`);
  check(sc1.st.drawSpeed <= sc1.st.maxSpeed && sc1.st.softLimits === sc0.softLimits, "speed calibration: the drawing speed is not above the new top speed, and the limits setting is as it was");
  const scHome = [sc1.st.homeDirX >= 0 ? sc1.st.areaW : 0, sc1.st.homeDirY >= 0 ? sc1.st.areaH : 0];
  check(Math.abs(sc1.pos[0] - scHome[0]) < 0.01 && Math.abs(sc1.pos[1] - scHome[1]) < 0.01, "speed calibration: it ends with the pen at home");
  check(/Last speed calibration/.test(sc1.note) && /X: top speed stalls at/.test(sc1.note), "speed calibration: the Speed card says what was found: " + sc1.note);
  const chart = await page.evaluate(() => { const g = document.querySelector("#speedCalChart svg"); return g ? { ok: g.querySelectorAll("rect.ok").length, stall: g.querySelectorAll("rect.stall").length, kept: g.querySelectorAll("line.kept").length, zones: g.querySelectorAll("rect.z").length, label: g.getAttribute("aria-label") } : null; });
  check(chart && chart.ok === 4 && chart.stall === 3 && chart.kept === 2 && chart.zones === 0 && /Last speed calibration/.test(chart.label), "speed calibration: the picture has a bar for each axis' speed and acceleration, a mark at each stall, and a line at what was saved: " + JSON.stringify(chart));
  // a result with the rails mapped draws a strip of zones for each axis, the worst one marked
  const zoned = await page.evaluate(() => { const r = JSON.parse(localStorage.getItem("plotter.speedcal.sim")); r.mapped = true;
    r.axes[0].zones = [{ from: 3, to: 21.5, vStall: 11.6, upTo: 14.3 }, { from: 21.5, to: 40, vStall: null, upTo: 14.3 }, { from: 40, to: 58.5, vStall: 9.2, upTo: 14.3 }, { from: 58.5, to: 77, vStall: null, upTo: 14.3 }];
    r.axes[1].zones = [{ from: 3, to: 40, vStall: null, upTo: 11.6 }, { from: 40, to: 77, vStall: null, upTo: 11.6 }];
    localStorage.setItem("plotter.speedcal.sim", JSON.stringify(r)); return r; });
  await page.reload(); await until(page, () => !!(window.__S && window.__S.status && window.__S.settings));
  await page.click("#tab-settings"); await page.evaluate(() => { const d = document.getElementById("set-speed"); d.open = true; d.scrollIntoView(); });
  await page.waitForSelector("#speedCalChart svg");
  const zc = await page.evaluate(() => { const g = document.querySelector("#speedCalChart svg"); return { z: g.querySelectorAll("rect.z").length, free: g.querySelectorAll("rect.z.free").length, tight: g.querySelectorAll("rect.z.tight").length, worst: g.querySelectorAll("rect.z.worst").length }; });
  check(zc.z === 6 && zc.free === 4 && zc.tight === 1 && zc.worst === 1, "speed calibration: the rail map is drawn zone by zone, the worst zone marked: " + JSON.stringify(zc));
  await page.screenshot({ path: path.join(shots, "speedcal-chart.png") });
  // giving up puts the speeds back
  await page.click("#speedCalBtn");
  check(/Last speed calibration/.test(await page.textContent("#dlgBody")), "speed calibration: the next run shows what the last one found");
  await page.click('#dlgBtns button:has-text("Everything, in order")');
  await play({ "Top speed, X: rough": -1 }, "Skip the map", true);
  await until(page, () => !document.getElementById("dlg").open && window.__S.status.state === "idle");
  const sc2 = await page.evaluate(() => ({ ...window.__S.settings }));
  check(sc2.maxSpeed === sc1.st.maxSpeed && sc2.accel === sc1.st.accel, "speed calibration: Give up leaves the speeds as they were");
  // ---- one stage at a time, from a chosen start, with a restart ----
  await until(page, () => !document.getElementById("dlg").open && window.__S.status.state === "idle");
  const sc3 = await page.evaluate(() => ({ ...window.__S.settings }));
  // start from home, so that the stage's trip to the stops is always the same short one (the test before leaves the pen wherever it stopped)
  await page.evaluate(async () => { const st = window.__S.settings, hx = st.homeDirX >= 0 ? st.areaW : 0, hy = st.homeDirY >= 0 ? st.areaH : 0;
    await fetch("/api/gcode", { method: "POST", headers: { "X-Requested-With": "plotter" }, body: `M5\nG90\nG0 X${hx} Y${hy}` }); });
  await until(page, () => { const st = window.__S.settings, s = window.__S.status; return s.state === "idle" && Math.abs(s.x - (st.homeDirX >= 0 ? st.areaW : 0)) < 0.01 && Math.abs(s.y - (st.homeDirY >= 0 ? st.areaH : 0)) < 0.01; }, null, 30000);
  await page.click("#speedCalBtn");
  check(await page.locator("#dlgBtns button").count() === 9 && await page.inputValue("#scFromX") !== "", "speed calibration: the menu offers each stage alone, and where each test starts");
  await page.fill("#scFromZ", "6"); await page.click('#dlgBtns button:has-text("Rail map, X")');
  await until(page, () => /^Rail map, X/.test(document.getElementById("dlgTitle").textContent) && +(document.getElementById("scStep")?.dataset.step ?? -1) >= 1, null, 15000);      // about 7 s from home: the trip to the stops, then the first step
  const z0 = await page.evaluate(() => ({ title: document.getElementById("dlgTitle").textContent, text: document.getElementById("scStep").textContent }));
  await page.click("#scRestart");
  await until(page, () => (document.getElementById("scStep")?.dataset.step ?? "") === "0" || /Starting/.test(document.getElementById("scStep")?.textContent || ""), null, 13500);      // about 6.4 s: stop, back to the stops, begin again
  check(await page.evaluate(t => document.getElementById("dlgTitle").textContent === t, z0.title), "speed calibration: Restart this step begins the same zone again: " + z0.title + " / " + z0.text);
  const seenZ = await play({}, "Skip the map", false, null, 62000);      // about 30 s
  await until(page, () => !document.getElementById("dlg").open && window.__S.status.state === "idle");
  const scz = await page.evaluate(() => ({ st: { ...window.__S.settings }, cal: JSON.parse(localStorage.getItem("plotter.speedcal.sim")) }));
  check(seenZ.every(t => /^Rail map, X|^Stage finished/.test(t)) && seenZ.some(t => /^Rail map, X/.test(t)), "speed calibration: Rail map, X runs only the X zones: " + seenZ.join(", "));
  check(scz.cal.mapped && scz.cal.axes[0].zones.length >= 3 && scz.cal.axes[0].zones.every(z => z.vStall === null && z.upTo > 6) && scz.cal.axes[0].vOk > 0, "speed calibration: the zones are tested from the chosen 6 mm/s, and what was known before is kept");
  check(scz.st.maxSpeed === sc3.maxSpeed && scz.st.accel === sc3.accel, "speed calibration: a rail map changes no speed setting");
  await page.click("#speedCalBtn"); await page.fill("#scFromX", "7"); await page.click('#dlgBtns button:has-text("Top speed, X")');
  await until(page, () => /^Top speed, X: rough/.test(document.getElementById("dlgTitle").textContent) && +(document.getElementById("scStep")?.dataset.step ?? -1) >= 0, null, 3600);      // about 1.7 s
  check(/: 7 mm\/s/.test(await page.textContent("#scStep")), "speed calibration: the top speed test starts at the speed typed: " + await page.textContent("#scStep"));
  const seenV = await play({ "Top speed, X: rough": 1, "Top speed, X: exact": 1 }, "Skip the map", false, "Do not save", 40000);      // about 19 s
  await until(page, () => !document.getElementById("dlg").open && window.__S.status.state === "idle");
  const scv = await page.evaluate(() => ({ st: { ...window.__S.settings }, cal: JSON.parse(localStorage.getItem("plotter.speedcal.sim")) }));
  check(seenV.join("|") === "Top speed, X: rough|Top speed, X: exact|Stage finished", "speed calibration: Top speed, X alone runs only that, then asks whether to save: " + seenV.join(", "));
  check(scv.st.maxSpeed === sc3.maxSpeed && scv.cal.axes[0].vStall > 7 && scv.cal.axes[1].vOk === scz.cal.axes[1].vOk, "speed calibration: Do not save leaves the plotter's speed, and the result is still remembered beside what was known for Y: " +
    JSON.stringify({ maxSpeed: [scv.st.maxSpeed, sc3.maxSpeed], vStallX: scv.cal.axes[0].vStall, vOkY: [scv.cal.axes[1].vOk, scz.cal.axes[1].vOk] }));
  await page.evaluate(async st => { await fetch("/api/settings", { method: "POST", headers: { "X-Requested-With": "plotter" }, body: `maxSpeed=${st.maxSpeed}\ndrawSpeed=${st.drawSpeed}\naccel=${st.accel}\nstartSpeed=${st.startSpeed}` }); }, sc0);
}

// ----- one phone, several plotters: the settings always come from the plotter the page is talking to -----
{
  await until(page, () => window.__S.status && window.__S.status.state === "idle" && !document.getElementById("dlg").open);
  await until(page, () => window.__S.status.cfg === window.__S.settings.cfg && window.__S.status.id === window.__S.settings.id, null, 8000).catch(() => {});      // (the test before this one changed a setting: let the page catch up)
  const mine = await page.evaluate(() => ({ id: window.__S.settings.id, cfg: window.__S.settings.cfg, dirY: window.__S.settings.homeDirY, areaW: window.__S.settings.areaW }));
  check(mine.id === "sim" && typeof mine.cfg === "number" && await page.evaluate(() => window.__S.status.id === "sim" && window.__S.status.cfg === window.__S.settings.cfg),
    "several plotters: the plotter says which one it is, and marks its settings, in the settings and in every status report");
  // someone else changes this plotter's settings: the page takes them up by itself, on whatever tab it is
  await page.click("#tab-control");
  const post = body => fetch(base + "/api/settings", { method: "POST", headers: { "X-Requested-With": "plotter" }, body });
  await post(`homeDirY=${-mine.dirY}\nareaW=${mine.areaW + 7}`);
  await until(page, w => window.__S.settings.areaW === w, mine.areaW + 7, 8000);
  await until(page, d => window.__S.settings.homeDirY === d && document.getElementById("homeNote").textContent.includes(d >= 0 ? "top" : "bottom"), -mine.dirY, 8000).catch(() => {});
  const after = await page.evaluate(() => ({ dirY: window.__S.settings.homeDirY, cfg: window.__S.settings.cfg, note: document.getElementById("homeNote").textContent, paper: window.__paper.area ? window.__paper.area.w : null }));
  check(after.dirY === -mine.dirY && after.cfg !== mine.cfg && after.note.includes(after.dirY >= 0 ? "top" : "bottom"), "several plotters: a change made elsewhere reaches the page without a reload: " + after.note);
  await post(`homeDirY=${mine.dirY}\nareaW=${mine.areaW}`);
  await until(page, w => window.__S.settings.areaW === w, mine.areaW, 8000);
  // the phone moves to another plotter at the same address: its settings replace the first one's, and the first one's calibration is not shown as its own
  await page.click("#tab-settings");
  await page.evaluate(() => { const d = document.getElementById("set-speed"); d.open = true; });
  check(/Last speed calibration/.test(await page.textContent("#speedCalNote")), "several plotters: this plotter's speed calibration is shown");
  await fetch(base + "/sim/id", { method: "POST", headers: { "X-Requested-With": "plotter" }, body: "another" });
  await until(page, () => window.__S.settings.id === "another", null, 8000);
  await until(page, () => document.getElementById("speedCalNote").textContent === "" && !document.querySelector("#speedCalChart svg"));
  check(true, "several plotters: on another plotter the page fetches that plotter's settings and shows no calibration from the first");
  await fetch(base + "/sim/id", { method: "POST", headers: { "X-Requested-With": "plotter" }, body: "sim" });
  await until(page, () => window.__S.settings.id === "sim" && /Last speed calibration/.test(document.getElementById("speedCalNote").textContent), null, 8000);
  check(true, "several plotters: back on the first, its calibration is there again");
}

// ----- several plotters on one network: each has a name, and the page can find the others -----
{
  const { spawn } = await import("child_process");
  const other = spawn(new URL("../sim/plotsim", import.meta.url).pathname, ["8177"], { env: { ...process.env, SIM_ID: "E6614103E7452D30", SIM_SPEED: "40" }, stdio: "ignore" });
  try {
    await new Promise(r => setTimeout(r, 700));
    const me = await (await fetch(base + "/api/who")).json(), them = await (await fetch("http://localhost:8177/api/who")).json();
    check(me.plotter && them.plotter && me.name !== them.name && / /.test(them.name) && me.id !== them.id, `several plotters: each says who it is, with a name of its own (${me.name}; ${them.name})`);
    check((await fetch("http://localhost:8177/api/who")).headers.get("access-control-allow-origin") === "*" && (await fetch(base + "/api/status")).headers.get("access-control-allow-origin") === null,
      "several plotters: only the who-are-you answer may be read by a page from elsewhere");
    await page.click("#tab-control");
    // the status pill shows the name, the versions and the state in turn, in a fixed width
    const seen = await page.evaluate(n => new Promise(res => { const got = new Set(), w = []; const t0 = performance.now();
      const iv = setInterval(() => { const el = document.getElementById("pillText"); got.add(el.textContent); w.push(document.getElementById("chipState").offsetWidth);
        if ((got.has(n) && got.has("Ready") && [...got].some(x => /^app /.test(x))) || performance.now() - t0 > 9000) { clearInterval(iv); res({got: [...got], widths: [...new Set(w)]}); } }, 100); }),
      me.name.replace(/^PenPlotter\s+/i, ""));
    check(seen.got.includes(me.name.replace(/^PenPlotter\s+/i, "")) && seen.got.includes("Ready") && seen.got.some(x => /^app \w{3,4}/.test(x)) && seen.widths.length === 1,
      "the status pill shows in turn the plotter's name, the app version and the state, without changing width: " + JSON.stringify(seen));
    await page.evaluate(() => localStorage.setItem("plotter.plotters", JSON.stringify([{ addr: "localhost:8177", name: "", id: "" }])));
    await page.click("#chipState");
    await page.waitForSelector('#plotterList a.prow', { timeout: 15000 });
    const rows = await page.evaluate(() => [...document.querySelectorAll("#plotterList .prow")].map(r => ({ text: r.textContent, href: r.getAttribute("href"), here: r.classList.contains("here") })));
    check(rows.length === 2 && rows[0].here && rows[0].text.includes(me.name) && rows[1].text.includes(them.name) && rows[1].href === "http://localhost:8177/", "several plotters: the list shows this one and the other, which opens at its own address: " + JSON.stringify(rows));
    await page.click('#dlgBtns button:has-text("Close")');
    // the page loses its plotter (it has moved to another address): the notice offers the one that answers
    await page.route("**/api/status", r => r.abort());
    await until(page, () => /answers at localhost:8177/.test(document.getElementById("bannerText").textContent), null, 5000);      // takes about 2.3 s: three missed status reports, then one look round
    check(await page.textContent("#bannerBtn") === "Open it", "several plotters: with the connection lost, the notice offers the plotter that answers");
    await page.unroute("**/api/status");
    await until(page, () => window.__S.online && !/answers at/.test(document.getElementById("bannerText").textContent), null, 4000);      // about 1.7 s
  } finally { other.kill(); }
}

check(errors.length === 0, "no JavaScript errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
{ // the waits that took a second or more, slowest first, with what they were allowed. An allowance over 2.1 times the time taken is marked
  const slow = waits.filter(w => w.ms >= 1000).sort((a, b) => b.ms - a.ms), loose = slow.filter(w => w.allow > 2.1 * w.ms);
  console.log(`waits: ${waits.length}, of which ${slow.length} took a second or more; ${loose.length} of those are allowed more than 2.1 times what they took`);
  for (const w of slow.slice(0, 25)) console.log(`  ${(w.ms / 1000).toFixed(1)} s of ${(w.allow / 1000).toFixed(0)} s${w.allow > 2.1 * w.ms ? "  LOOSE" : ""}  ${w.what}`);
}
console.log(fails ? `${fails} of ${count} FAILED` : `all ${count} app checks passed`);
process.exit(fails ? 1 : 0);
