// The cloud log and queued tests through the app (js/cloud.js), against the simulator, with the Worker answered here.
//   node test_web/cloud.test.mjs http://localhost:8176
import { createRequire } from "module";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const base = process.argv[2] || "http://localhost:8176";
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
const H = { "X-Requested-With": "plotter" };
await fetch(base + "/api/stop", { method: "POST", headers: H });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await ctx.route("https://playground.axidesigns.com/**", r => r.abort());
const reports = [];
let queued = [{ id: 7, test: "move", args: "0 10" }, { id: 8, test: "gcode", args: "M500" }, { id: 9, test: "status", args: "" }];
await ctx.route("https://penplotter-logs.cloudflare-com-cc6.workers.dev/**", async route => {
  const req = route.request(), url = req.url();
  const CORS = { "Access-Control-Allow-Origin": "*" };
  if (url.includes("/tasks?")) { const t = queued; queued = []; return route.fulfill({ body: JSON.stringify({ tasks: t }), contentType: "application/json", headers: CORS }); }
  if (url.endsWith("/report")) { reports.push(JSON.parse(req.postData())); return route.fulfill({ body: '{"ok":true}', contentType: "application/json", headers: CORS }); }
  return route.fulfill({ status: 404, body: "{}", headers: CORS });
});
await ctx.addInitScript(() => { window.__cloudTest = true; });      // the app leaves the simulator out of the cloud otherwise
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
const y0 = (await (await fetch(base + "/api/status")).json()).y;
await page.goto(base);
const until = async (fn, ms) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) return false; await new Promise(r => setTimeout(r, 100)); } return true; };
check(await until(() => reports.some(r => r.kind === "result" && r.task === 7), 15000), "a queued move is run and reported");
const r7 = reports.find(r => r.task === 7);
check(r7 && /answered in \d+ ms/.test(r7.lines.join(" ")) && /idle again after \d+ ms/.test(r7.lines.join(" ")), "with how long it took: " + (r7 && r7.lines.join(" | ")));
const y1 = (await (await fetch(base + "/api/status")).json()).y;
check(Math.abs(y1 - y0 - 10) < 0.05 || Math.abs(y1 - y0) < 0.05 && false, `the plotter really moved 10 mm (y ${y0} -> ${y1})`);
check(await until(() => reports.some(r => r.task === 8), 8000) && /refused: not an allowed command: M500/.test(reports.find(r => r.task === 8).lines[0]), "commands outside the list are refused");
check(await until(() => reports.some(r => r.task === 9), 8000) && /^status \{/.test(reports.find(r => r.task === 9).lines[0]), "status is reported");
check(await until(() => reports.some(r => r.kind === "log" && r.source === "app") && reports.some(r => r.kind === "log" && r.source === "plotter"), 25000), "the app's log and the plotter's are uploaded");
const pl = reports.find(r => r.kind === "log" && r.source === "plotter");
const wrapped = (await (await fetch(base + "/api/devlog")).json()).seq > 200;      // after other suites the start-up line has scrolled out of its 200
check(pl && (wrapped || pl.lines.some(l => /started: firmware/.test(l))) && pl.lines.some(l => /app G0 X0 Y10/.test(l)), "the plotter's log has its start (unless it has scrolled out) and the move");
const n = reports.filter(r => r.kind === "log" && r.source === "plotter").length;
await page.waitForTimeout(16000);
const again = reports.filter(r => r.kind === "log" && r.source === "plotter");
check(again.length >= n && again.slice(n).every(r => !r.lines.some(l => /started: firmware/.test(l))), "later uploads send only new lines");
check(errors.length === 0, "no page errors: " + errors.join("; "));
// a page from this computer (the simulator, every other test) never reaches the real cloud, whatever its plotter is called
// (2026-12-20: a test that renamed its simulator took a real queued task)
const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
let hits = 0;
await ctx2.route("https://playground.axidesigns.com/**", r => r.abort());
await ctx2.route("https://penplotter-logs.cloudflare-com-cc6.workers.dev/**", r => { hits++; return r.fulfill({ body: '{"tasks":[]}', contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" } }); });
const p2 = await ctx2.newPage();
await p2.goto(base);
for (let t0 = Date.now(); !(await p2.evaluate(() => !!(window.__S && window.__S.status && window.__S.settings))) && Date.now() - t0 < 8000;) await p2.waitForTimeout(100);      // (waitForFunction can be refused by the page's script policy)
await p2.evaluate(() => setInterval(() => { window.__S.status.id = "another"; window.__S.settings.id = "another"; }, 50));      // the status poll puts "sim" back
await p2.waitForTimeout(7000);      // two task checks and part of an upload round would have gone out
check(hits === 0, "a page served from this computer never calls the cloud, even with its plotter renamed (" + hits + " calls)");
await browser.close();
console.log(fails ? `${fails} of ${count} checks FAILED` : `all ${count} cloud checks passed`);
process.exit(fails ? 1 : 0);
