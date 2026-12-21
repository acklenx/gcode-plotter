// The two logs to copy (js/diag.js on the phone, lib/plotcore/devlog.h on the plotter), against the simulator.
//   node test_web/logs.test.mjs http://localhost:8176
import { createRequire } from "module";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const base = process.argv[2] || "http://localhost:8176";
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
async function until(pg, fn, arg, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (await pg.evaluate(fn, arg)) return;
    if (Date.now() > end) throw new Error("timed out waiting for: " + fn);
    await new Promise(r => setTimeout(r, 80));
  }
}
await fetch(base + "/api/stop", { method: "POST", headers: { "X-Requested-With": "plotter" } });      // an earlier test may have left an upload half done
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
await ctx.route("https://playground.axidesigns.com/**", r => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
await page.goto(base);
await page.evaluate(() => localStorage.removeItem("pp.diag"));
await page.reload();
await until(page, () => window.__S.status && window.__S.status.state === "idle", null, 8000);

// a move: both logs say what happened to it, and how long each part took
await page.click("#tab-control");
await page.click('#stepSeg [data-step="25"]');
await page.click('[aria-label^="Move up"]');
await until(page, () => /moved for/.test(document.querySelector("#toasts") && JSON.stringify(localStorage.getItem("pp.diag") || "")), null, 15000).catch(() => {});
await until(page, () => /cmd .*G0 X0 Y25.*reached the plotter and answered in [\d.]+ s, waited there [\d.]+ s, moved for [\d.]+ s \(25\.0 mm at the set top speed of [\d.]+ mm\/s should take about [\d.]+ s\)/.test(localStorage.getItem("pp.diag") || ""), null, 15000);
check(true, "the app log times the move: to the plotter, waiting there, moving, against what the speed setting says");

await page.click("#tab-settings");
await page.click("#logsBtn");
await page.waitForSelector("#dlg[open] textarea.logbox");
check(await page.evaluate(() => [...document.querySelectorAll("#dlgBtns button")].filter(b => b.classList.contains("primary")).map(b => b.textContent).join() === "Close"),
  "Logs: copying is never the default button (Close is), so a stray tap does not copy");
await until(page, () => !/Reading the plotter log/.test(document.querySelector("#dlg textarea.logbox").value), null, 5000);
const [plotter, app] = await page.$$eval("#dlg textarea.logbox", ts => ts.map(t => t.value));
check(/^Plotter log, read /.test(plotter) && /Firmware \S+ .*board rpipico2w, hardware revision 1, up \d+/.test(plotter), "the plotter log starts with which firmware and board, and how long it has been up");
const logWrapped = (await (await fetch(base + "/api/devlog")).json()).seq > 200;      // after other suites the start-up line has scrolled out of its 200
check(logWrapped || /started: firmware /.test(plotter), "the plotter log has the start-up (unless it has scrolled out)");
check(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} +\+ *[\d.]+ s  app G0 X0 Y25 -> ok \(waited [\d.]+ s, ran [\d.]+ s\)/i.test(plotter), "the plotter log has the move, on the phone's clock, with how long it waited and ran there: " + plotter.split("\n").filter(l => /G0/.test(l)).join(" | "));
check(/^Pen plotter log, copied /.test(app) && /Settings \(read from the plotter\): speed override \d+%, steps\/mm [\d.]+\/[\d.]+, top speed [\d.]+ mm\/s/.test(app) && /Connection: /.test(app), "the app log starts with the connection and the speed settings");
check(/link +now connected by/.test(app) && /state +- -> idle/.test(app), "the app log has the connection and the plotter's states:\n" + app);
await page.click('#dlgBtns button:has-text("Copy both")');
const clip = await page.evaluate(() => navigator.clipboard.readText());
check(clip.startsWith("Pen plotter log, copied") && clip.includes("Plotter log, read") && clip.includes("app G0 X0 Y25"), "Copy both puts both logs on the clipboard, the app's first (" + clip.length + " characters)");
check(/\nCloud: sending logs: .*; tests: .*\(last asked /.test(clip), "the copied header says what the cloud is doing: " + (clip.match(/\nCloud: .*/) || [""])[0]);
await until(page, () => /Copied both logs/.test(document.getElementById("toasts").textContent), null, 3000);
check(true, "and says so");

// it survives a reload; Help and About open it too
await page.reload();
await page.evaluate(() => document.getElementById("aboutBtn").click());
await page.click('#dlgBtns button:text-is("Logs")');
await page.waitForSelector("#dlg[open] textarea.logbox");
const app2 = (await page.$$eval("#dlg textarea.logbox", ts => ts.map(t => t.value)))[1];
check(/G0 X0 Y25/.test(app2), "the app log is still there after a reload, and About opens it");
await page.click('#dlgBtns button:has-text("Close")');

// Copy logs: both on the clipboard, nothing shown
await page.evaluate(() => { navigator.clipboard.writeText(""); document.getElementById("toasts").replaceChildren(); });
await page.click("#tab-settings");
await page.click("#copyLogsBtn");
await until(page, () => /Copied both logs/.test(document.getElementById("toasts").textContent), null, 5000);
const clip2 = await page.evaluate(() => navigator.clipboard.readText());
check(clip2.startsWith("Pen plotter log, copied") && clip2.includes("Plotter log, read") &&!(await page.isVisible("#dlg[open]")), "Copy logs copies both logs without opening anything");
await page.evaluate(() => { document.getElementById("toasts").replaceChildren(); document.getElementById("aboutBtn").click(); });
await page.click('#dlgBtns button:has-text("Copy logs")');
await until(page, () => /Copied both logs/.test(document.getElementById("toasts").textContent), null, 5000);
check(!(await page.isVisible("#dlg[open]")), "About has Copy logs too, next to Logs");

// saved while lines keep coming (until 2026-12-20 each line pushed the save back, so a steady stream was never saved)
const saved = await page.evaluate(async () => {
  for (let i = 0; i < 20; i++) { window.__diag.log("test", "steady " + i); await new Promise(r => setTimeout(r, 100)); }      // 2 s, a line every 100 ms
  return (localStorage.getItem("pp.diag") || "").includes("steady 15");
});
check(saved, "the app log is saved while lines keep coming, not only once they stop");
// a copy keeps the newest lines only, so a long paste is not cut off before them
await page.evaluate(() => { navigator.clipboard.writeText(""); document.getElementById("toasts").replaceChildren(); for (let i = 0; i < 150; i++) window.__diag.log("test", "filler " + i); });
await page.click("#tab-settings");
await page.click("#copyLogsBtn");
await until(page, () => /Copied both logs/.test(document.getElementById("toasts").textContent), null, 5000);
const clip3 = await page.evaluate(() => navigator.clipboard.readText());
check(clip3.includes("filler 149") && !clip3.includes("filler 80 ") && !/filler 80\n/.test(clip3) && /\(the newest 60 lines of \d+; Logs shows them all\)/.test(clip3), "a copy keeps the newest 60 lines of each log (" + clip3.length + " characters)");
check(/app +opened: build \w+, detailed log/.test(await page.evaluate(() => localStorage.getItem("pp.diag") || "")),"the app log says when the app was opened, and which log it keeps");

// the short log: switched off on the plotter, both logs leave out the moves but keep what matters
await page.evaluate(() => window.__api.saveSettings({ logDetail: 0 }));
await until(page, () => !window.__diag.isDetailed(), null, 5000);      // picked up from the plotter's settings
const devSeq = (await (await fetch(base + "/api/devlog")).json()).seq;
const appBefore = await page.evaluate(() => window.__diag.after("").next);      // the last line's time
await page.click("#tab-control");
await page.click('[aria-label^="Move down"]');
await until(page, () => window.__S.status && window.__S.status.state === "idle" && !document.getElementById("cmdState").className.includes("busy"), null, 15000);
await page.waitForTimeout(400);
const appNew = await page.evaluate(s => window.__diag.after(s).lines, appBefore);
const devNew = (await (await fetch(base + "/api/devlog?since=" + devSeq)).json()).lines.map(l => l[2]);
check(!appNew.some(l => / cmd /.test(l)) && !devNew.some(l => /G0/.test(l)), "short log: the move is in neither log: app " + JSON.stringify(appNew) + " plotter " + JSON.stringify(devNew));
check(await page.evaluate(() => /short from here on/.test(window.__diag.text())), "the app log says it switched to the short log");
await page.evaluate(() => window.__api.saveSettings({ logDetail: 1 }));
await until(page, () => window.__diag.isDetailed(), null, 5000);
check(true, "and back to detailed when the plotter's setting is on again");
// a move the app sends: the pen on the screen sets off at once along it (before any report), and settles on the reported place
await page.click("#tab-control");
await until(page, () => window.__S.status && window.__S.status.state === "idle", null, 10000);
await page.click('#stepSeg [data-step="5"]');
// (the simulator runs 40 times faster than a real plotter, so the screen's own reckoning is checked with the move announced but
// not sent: it must glide along it at the real plotter's speed, about 0.9 s for 5 mm here)
const sx = await page.evaluate(() => window.__live().shown.x);
await page.evaluate(() => window.__emit("expectmove", ["G91", "G0 X5 Y0", "G90"]));
await page.waitForTimeout(300);
const mid = await page.evaluate(() => window.__live());
check(mid.ahead && mid.shown.x > sx + 0.3 && mid.shown.x < sx + 4.7, `the pen on the screen sets off along a move as it is sent, at the plotter's speed (${sx.toFixed(2)} -> ${mid.shown.x.toFixed(2)} after 0.3 s)`);
await until(page, () => !window.__live().ahead, null, 5000);      // nothing really moved: it goes back to the reports
await page.waitForTimeout(400);                                    // (gliding back takes 0.26 s)
check(Math.abs(await page.evaluate(() => window.__live().shown.x) - sx) < 0.3, "a move that never happens is dropped, back to where the plotter says the pen is");
// and a real one ends where the plotter says
await page.click('[aria-label^="Move right"]');
await until(page, () => window.__S.status.state === "idle" && !window.__live().ahead && window.__S.status.x > 0, null, 8000);
const endS = await page.evaluate(() => [window.__live().shown.x, window.__S.status.x]);
check(Math.abs(endS[0] - endS[1]) < 0.05 && Math.abs(endS[1] - (sx + 5)) < 0.2, "and settles where the plotter says it is: " + JSON.stringify(endS));
await page.click('[aria-label^="Move left"]');
await until(page, () => window.__S.status.state === "idle" && !window.__live().ahead, null, 8000);
// snap to grid: the Grid button sets snapping and the size; a tap at (37, 22) with a 10 mm grid sends the pen to (40, 20)
await page.click("#gridBtn");
await page.waitForSelector("#dlg[open] #snapChk");
await page.locator("#dlg label.switch", { has: page.locator("#snapChk") }).click();
await page.click('#gridSeg [data-grid="10"]');
await page.click('#dlgBtns button:has-text("Done")');
check(await page.evaluate(() => window.__paper.snap === true && window.__paper.grid === 10 && document.getElementById("gridBtn").getAttribute("aria-pressed") === "true"), "the Grid button turns snapping on, with a 10 mm grid");
await page.locator("label.switch", { has: page.locator("#tapMove") }).click();
const pbox = await page.locator("#paper").boundingBox(), pg = await page.evaluate(() => ({ k: window.__paper.k, ox: window.__paper.ox, oy: window.__paper.oy }));
await page.mouse.click(pbox.x + pg.ox + 37 * pg.k, pbox.y + pg.oy - 22 * pg.k);
let snapS = null;
for (const t0 = Date.now(); Date.now() - t0 < 10000;) { snapS = await (await fetch(base + "/api/status")).json(); if (snapS.state === "idle" && Math.abs(snapS.x - 40) < 0.2 && Math.abs(snapS.y - 20) < 0.2) break; await new Promise(r => setTimeout(r, 50)); }
check(Math.abs(snapS.x - 40) < 0.2 && Math.abs(snapS.y - 20) < 0.2, `a tap at (37, 22) snaps to the grid: the pen goes to (40, 20), got (${snapS.x}, ${snapS.y})`);
await page.locator("label.switch", { has: page.locator("#tapMove") }).click();
await page.reload();
await until(page, () => window.__paper && window.__paper.snap === true && window.__paper.grid === 10, null, 8000);
check(true, "snapping and the grid size are remembered after a reload");
// the grid drawn is the grid snapped to, however close its lines are on screen (a phone draws 1 mm at about 2 px)
for (const g of [1, 2, 5]) {
  await page.evaluate(g => window.__paper.set({grid: g}), g);
  await page.waitForTimeout(80);
  const gs = await page.evaluate(() => ({shown: window.__paper.gridShown, k: window.__paper.k}));
  check(gs.shown === g, `with snap on, the ${g} mm grid is drawn at ${g} mm (drawn ${gs.shown} mm at ${gs.k.toFixed(2)} px/mm)`);
}
await page.evaluate(() => { localStorage.removeItem("plotter.snap"); localStorage.removeItem("plotter.grid"); window.__paper.set({snap: false, grid: 10}); });
// a picture to trace over: chosen from a file, shown faded under the paper fitted to the area, moved by dragging, faded,
// remembered, removed
await page.click("#tab-create");
await page.click('#toolGrid [data-id="sketch"]');
// the picture button above the paper offers both: a file on this device, or a link
await page.click("#refBtn");
await page.waitForSelector("#dlg[open] #refPickFile");
check(await page.locator("#dlg[open] #refUrlIn").count() === 1 && await page.locator("#dlg[open] #refGo").count() === 1, "the picture button offers a file on this device and a link box");
await page.fill("#refUrlIn", "http://example.com/a.png");
await page.click("#refGo");
check(await page.locator("#dlg[open]").count() === 1, "a link that is not https:// is refused and the box stays open");
const chooserP = page.waitForEvent("filechooser");
await page.click("#refPickFile");
await (await chooserP).setFiles(new URL("./colors.svg", import.meta.url).pathname);
await until(page, () => !!window.__ref && !!window.__ref() && window.__paper.ref && window.__paper.ref.img, null, 5000);
check(await page.locator("#refCtl").isVisible() && await page.locator("#refAlpha").isVisible(), "once loaded, the picture's bar with the see-through slider shows above the paper");
// it is really drawn: pixels inside the picture change when it is hidden
const shot = () => page.evaluate(() => { const p = window.__paper, r = p.ref, cv = document.getElementById("paper"), c = cv.getContext("2d"), d = p.dpr, out = [];
  for (const [fx, fy] of [[.25, .25], [.5, .5], [.75, .75], [.25, .75], [.75, .25]]) { const x = (p.ox + (r.x + r.w * fx) * p.k) * d, y = (p.oy - (r.y + r.h * fy) * p.k) * d; out.push([...c.getImageData(Math.round(x), Math.round(y), 1, 1).data].join()); }
  return out.join("|"); });
await page.evaluate(() => { window.__paper.ref.alpha = 1; window.__paper.invalidate(); });
await page.waitForTimeout(80);
const withPic = await shot();
await page.click("#refHide");
await page.waitForTimeout(80);
const noPic = await shot();
check(withPic !== noPic, "the picture is drawn on the paper (pixels change when it is hidden)");
await page.click("#refHide");
await page.evaluate(() => { window.__paper.ref.alpha = 0.4; window.__paper.invalidate(); });
const r1 = await page.evaluate(() => ({ r: window.__ref(), a: window.__paper.area }));
check(r1.r.show && r1.r.alpha === 0.4 && r1.r.w <= r1.a.w + 0.01 && r1.r.h <= r1.a.h + 0.01 && (Math.abs(r1.r.w - r1.a.w) < 0.01 || Math.abs(r1.r.h - r1.a.h) < 0.01),
  "a picture to trace over is shown faded under the paper, fitted to the drawing area: " + JSON.stringify(r1.r));
await page.locator("label.switch", { has: page.locator("#refAdjust") }).click();
const qb = await page.locator("#paper").boundingBox(), qg = await page.evaluate(() => ({ k: window.__paper.k, ox: window.__paper.ox, oy: window.__paper.oy }));
const cx = r1.r.x + r1.r.w / 2, cy = r1.r.y + r1.r.h / 2;
await page.mouse.move(qb.x + qg.ox + cx * qg.k, qb.y + qg.oy - cy * qg.k);
await page.mouse.down();
await page.mouse.move(qb.x + qg.ox + (cx - 10) * qg.k, qb.y + qg.oy - cy * qg.k, { steps: 5 });
await page.mouse.up();
const r2 = await page.evaluate(() => window.__ref());
check(Math.abs(r2.x - (r1.r.x - 10)) < 0.5 && Math.abs(r2.y - r1.r.y) < 0.5, `while adjusting, dragging the picture moves it (x ${r1.r.x.toFixed(1)} -> ${r2.x.toFixed(1)}, y ${r1.r.y.toFixed(2)} -> ${r2.y.toFixed(2)})`);
await page.fill("#refAlpha", "0.7"); await page.dispatchEvent("#refAlpha", "input"); await page.dispatchEvent("#refAlpha", "change");
check(await page.evaluate(() => window.__ref().alpha === 0.7), "the strength slider fades it in and out");
await page.reload();
await until(page, () => window.__ref && window.__ref() && Math.abs(window.__ref().alpha - 0.7) < 1e-6, null, 8000);
check(Math.abs((await page.evaluate(() => window.__ref().x)) - r2.x) < 0.01, "the picture and where it was put are remembered after a reload");
// the bar is there on any screen, not only in Sketch
await page.click("#tab-control");
await page.fill("#refAlpha", "0.3"); await page.dispatchEvent("#refAlpha", "input");
check(await page.locator("#refCtl").isVisible() && await page.evaluate(() => Math.abs(window.__ref().alpha - 0.3) < 1e-6), "the see-through slider works from another screen too");
await page.click("#refRemove");
check(await page.evaluate(() => window.__ref() === null && !window.__paper.ref), "Remove takes the picture away");
// a move started elsewhere (the cloud, USB, another phone) shows in the readout within a third of a second or so, not a second
await page.click("#tab-control");
await until(page, () => window.__S.status && window.__S.status.state === "idle", null, 10000);
await page.waitForTimeout(1000);      // settled: the app is polling an idle plotter
const x0 = await page.textContent("#posX");
const tSent = Date.now();
await fetch(base + "/api/gcode", { method: "POST", headers: { "X-Requested-With": "plotter" }, body: "G91\nG0 X3\nG90" });
await until(page, x => document.getElementById("posX").textContent !== x, x0, 3000);
const seenMs = Date.now() - tSent;
check(seenMs < 700, "a move started outside the app shows in the readout in " + seenMs + " ms (under 0.7 s)");
await fetch(base + "/api/gcode", { method: "POST", headers: { "X-Requested-With": "plotter" }, body: "G91\nG0 X-3\nG90" });
check(errors.length === 0, "no page errors: " + errors.join("; "));
await browser.close();
console.log(fails ? `${fails} of ${count} checks FAILED` : `all ${count} log checks passed`);
process.exit(fails ? 1 : 0);
