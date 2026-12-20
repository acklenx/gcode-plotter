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
const [plotter, app] = await page.$$eval("#dlg textarea.logbox", ts => ts.map(t => t.value));
check(/^Plotter log, read /.test(plotter) && /Firmware \S+ .*board pico2w, hardware revision 1, up \d+/.test(plotter), "the plotter log starts with which firmware and board, and how long it has been up");
check(/started: firmware /.test(plotter), "the plotter log has the start-up");
check(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} +\+ *[\d.]+ s  app G0 X0 Y25 -> ok \(waited [\d.]+ s, ran [\d.]+ s\)/i.test(plotter), "the plotter log has the move, on the phone's clock, with how long it waited and ran there: " + plotter.split("\n").filter(l => /G0/.test(l)).join(" | "));
check(/^Pen plotter log, copied /.test(app) && /Settings \(read from the plotter\): speed override \d+%, steps\/mm [\d.]+\/[\d.]+, top speed [\d.]+ mm\/s/.test(app) && /Connection: /.test(app), "the app log starts with the connection and the speed settings");
check(/link +now connected by/.test(app) && /state +- -> idle/.test(app), "the app log has the connection and the plotter's states:\n" + app);
await page.click('#dlgBtns button:has-text("Copy both")');
const clip = await page.evaluate(() => navigator.clipboard.readText());
check(clip.startsWith("Plotter log, read") && clip.includes("Pen plotter log, copied") && clip.includes("app G0 X0 Y25"), "Copy both puts both logs on the clipboard (" + clip.length + " characters)");
await until(page, () => /Copied both logs/.test(document.getElementById("toasts").textContent), null, 3000);
check(true, "and says so");

// it survives a reload; Help and About open it too
await page.reload();
await page.evaluate(() => document.getElementById("aboutBtn").click());
await page.click('#dlgBtns button:has-text("Logs")');
await page.waitForSelector("#dlg[open] textarea.logbox");
const app2 = (await page.$$eval("#dlg textarea.logbox", ts => ts.map(t => t.value)))[1];
check(/G0 X0 Y25/.test(app2), "the app log is still there after a reload, and About opens it");
await page.click('#dlgBtns button:has-text("Close")');
check(errors.length === 0, "no page errors: " + errors.join("; "));
await browser.close();
console.log(fails ? `${fails} of ${count} checks FAILED` : `all ${count} log checks passed`);
process.exit(fails ? 1 : 0);
