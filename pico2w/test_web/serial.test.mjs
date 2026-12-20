// The app's USB (Web Serial) path, with a fake serial port bridged to the simulator.
// It checks the framing the firmware expects: "@METHOD path body" with "\n" escaped,
// answered by "@code json". The firmware side of this is covered by test_core.cpp.
//   node test_web/serial.test.mjs http://localhost:8176
import { createRequire } from "module";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const base = process.argv[2] || "http://localhost:8176";
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
async function until(pg, fn, arg, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await pg.evaluate(fn, arg)) return;
    if (Date.now() > end) throw new Error("timed out waiting for: " + fn);
    await new Promise(r => setTimeout(r, 80));
  }
}
const H = { "X-Requested-With": "plotter" };
await fetch(base + "/api/stop", { method: "POST", headers: H });
await new Promise(r => setTimeout(r, 300));
await fetch(base + "/api/settings/reset", { method: "POST", headers: H });
await fetch(base + "/api/gcode", { method: "POST", headers: H, body: "G90\nG92 X0 Y0" });

const browser = await chromium.launch();
const sctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await sctx.route("https://playground.axidesigns.com/**", r => r.abort());      // no live update source in this test
const page = await sctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
await page.addInitScript(() => {
  // A pretend USB port: every "@..." line written is turned into the matching HTTP call.
  window.__serial = { lines: 0, opened: false, sample: [] };
  const fake = {
    async open(opts) { window.__serial.opened = opts.baudRate; },
    writable: null, readable: null,
  };
  let push;
  fake.readable = new ReadableStream({ start(c) { push = s => c.enqueue(new TextEncoder().encode(s)); } });
  let buf = "";
  fake.writable = new WritableStream({
    async write(chunk) {
      buf += new TextDecoder().decode(chunk);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        window.__serial.lines++;
        if (window.__serial.sample.length < 400) window.__serial.sample.push(line.slice(0, 80));
        const m = /^@(\S+) (\S+)(?: ([\s\S]*))?$/.exec(line);
        if (!m) { push("ERR UNKNOWN CMD\n"); continue; }
        const body = (m[3] || "").replace(/\\(.)/g, (_, ch) => (ch === "n" ? "\n" : ch));
        const r = await window.__realFetch(m[2], { method: m[1], headers: { "X-Requested-With": "plotter" }, body: m[1] === "POST" ? body : undefined, cache: "no-store" });
        push("OK noise line that must be ignored\n@" + r.status + " " + (await r.text()) + "\n");
      }
    },
  });
  window.__realFetch = window.fetch.bind(window);
  window.__httpApiCalls = 0;
  window.fetch = (u, o) => { if (String(u).includes("/api/")) window.__httpApiCalls++; return window.__realFetch(u, o); };
  Object.defineProperty(navigator, "serial", { value: { requestPort: async f => { window.__serial.filters = f; return fake; } }, configurable: true });
});
await page.goto(base);
await until(page, () => document.getElementById("stateText").textContent === "Ready");
await page.click("#tab-settings");
check(await page.isVisible("#usbBtn"), "Connect by USB is offered when the browser supports it");
await page.click("#usbBtn");
await until(page, () => window.__serial.opened === 115200);
await page.waitForTimeout(1500);
const httpBefore = await page.evaluate(() => window.__httpApiCalls);
await page.waitForTimeout(1500);
const s1 = await page.evaluate(() => ({ lines: window.__serial.lines, http: window.__httpApiCalls, vendor: window.__serial.filters.filters[0].usbVendorId, about: document.getElementById("aboutNote").textContent }));
check(s1.vendor === 0x2e8a, "asks for a Raspberry Pi USB device");
check(s1.lines > 2 && s1.http === httpBefore, "after connecting, status polling goes over USB only (" + s1.lines + " lines, no HTTP)");
check(/USB/.test(s1.about), "the app says it is connected by USB");
// jog over USB
await page.click("#tab-control");
await page.click('#stepSeg [data-step="5"]');
await page.click('[aria-label^="Move right"]');
await until(page, () => document.getElementById("posX").textContent.trim() === "5.0");
check(true, "jogging works over USB");
// a multi-line job over USB (newlines escaped, chunks under the firmware's line limit)
await page.click("#tab-library");
await page.waitForSelector("#demos .tile");
await page.locator("#demos .tile button.open", { hasText: "Five rings" }).click();
await until(page, () => window.__S.doc && window.__S.doc.name === "Five rings");
for (const sw of await page.$$("#layers .layerbody .switch input")) if (await sw.isChecked()) await sw.evaluate(e => e.click());
await page.waitForTimeout(300);
const total = await page.evaluate(() => window.__S.plan.lines.length);
await page.click("#startBtn");
if (await page.locator("#dlg[open]").count()) await page.click("#dlgBtns .primary");
await until(page, n => window.__S.status.job.total === n && window.__S.status.job.done === n && window.__S.status.state === "idle", total, 240000);
const end = await page.evaluate(() => ({ job: window.__S.status.job, sample: window.__serial.sample, http: window.__httpApiCalls }));
check(end.job.total === total && end.job.done === total && end.job.errors === 0, "a " + total + "-line drawing uploaded and ran over USB: " + end.job.done + "/" + end.job.total);
if (process.env.DEBUG_SERIAL) console.log(JSON.stringify(end.sample.filter(l => !l.startsWith("@GET /api/status")).slice(-8)), await page.evaluate(() => [document.getElementById("toasts").textContent, document.getElementById("docNote").textContent]));
const appends = end.sample.filter(l => l.startsWith("@POST /api/job/append"));
check(appends.length >= 1 && appends.every(l => l.includes("\\n")), "job chunks are sent as single lines with escaped newlines");
check(end.http === httpBefore, "nothing fell back to HTTP during the job");
check(errors.length === 0, "no JavaScript errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(fails ? fails + " of " + count + " FAILED" : "all " + count + " USB-path checks passed");
process.exit(fails ? 1 : 0);
