// The app's Bluetooth (Web Bluetooth) path, with a pretend plotter bridged to the simulator. The pretend one behaves like
// src/ble_link.h: it takes writes no longer than one packet (MTU - 3), answers "@MTU" itself, passes "@..." lines on,
// and sends each reply back in packet-sized notifications.
//   node test_web/ble.test.mjs http://localhost:8176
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
await fetch(base + "/api/settings", { method: "POST", headers: H, body: "homeDirX=-1\nhomeDirY=1" });      // home top left
const areaH = (await (await fetch(base + "/api/settings")).json()).areaH;
await fetch(base + "/api/gcode", { method: "POST", headers: H, body: "G90\nG92 X0 Y" + areaH });

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
await page.addInitScript(() => {
  const MTU = 185, ROOM = MTU - 3;
  const B = window.__ble = { held: [], lines: 0, sample: [], maxWrite: 0, notes: 0, maxNote: 0, connects: 0, options: null, mtuAsked: 0 };
  const SVC = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
  const listeners = {};
  let notifying = false, connected = false, buf = "";
  const tx = {
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    async startNotifications() { notifying = true; },
  };
  const notify = text => {
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += ROOM) {
      const part = bytes.slice(i, i + ROOM);
      B.notes++; B.maxNote = Math.max(B.maxNote, part.length);
      const ev = { target: { value: new DataView(part.buffer) } };
      setTimeout(() => { if (connected && notifying) for (const f of listeners.characteristicvaluechanged || []) f(ev); }, 2);
    }
  };
  const rx = {
    properties: { write: true, writeWithoutResponse: true },
    async writeValueWithoutResponse(data) { B.quick = (B.quick || 0) + 1; return this.writeValueWithResponse(data, true); },
    async writeValueWithResponse(data, quick) {
      if (!quick) B.slow = (B.slow || 0) + 1;
      if (!connected) throw new Error("GATT Server is disconnected.");
      B.maxWrite = Math.max(B.maxWrite, data.byteLength);
      if (data.byteLength > ROOM) throw new Error("write longer than one packet: " + data.byteLength);
      buf += new TextDecoder().decode(data);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        B.lines++;
        if (B.sample.length < 400) B.sample.push(line.slice(0, 80));
        if (line === "@MTU") { B.mtuAsked++; notify('@200 {"mtu":' + MTU + "}\n"); continue; }
        const m = /^@(\S+) (\S+)(?: ([\s\S]*))?$/.exec(line);
        if (!m) { notify("ERR only @ requests over Bluetooth\n"); continue; }
        const body = (m[3] || "").replace(/\\(.)/g, (_, ch) => (ch === "n" ? "\n" : ch));
        if (B.hold) { B.held.push(line); }
        if (line.startsWith("@GET /api/settings") && !B.lostSettings) { B.lostSettings = true; continue; }      // first one never answered
        window.__realFetch(m[2], { method: m[1], headers: { "X-Requested-With": "plotter" }, body: m[1] === "POST" ? body : undefined, cache: "no-store" })
          .then(async r => { const t = "@" + r.status + " " + (await r.text()) + "\n"; while (B.hold) await new Promise(f => setTimeout(f, 20)); notify(t); });
      }
    },
  };
  const device = {
    name: "PenPlotter Brave Otter",
    _l: [],
    addEventListener(t, f) { if (t === "gattserverdisconnected") this._l.push(f); },
    gatt: {
      get connected() { return connected; },
      async connect() {
        if (B.refuse) throw new Error("out of range");
        connected = true; notifying = false; B.connects++;
        for (const k in listeners) delete listeners[k];
        return { getPrimaryService: async u => { if (u !== SVC) throw new Error("no such service"); return { getCharacteristic: async c => (c.endsWith("0002-b5a3-f393-e0a9-e50e24dcca9e") ? rx : tx) }; } };
      },
      disconnect() { connected = false; },
    },
  };
  B.drop = () => { connected = false; for (const f of device._l) f({}); };
  window.__realFetch = window.fetch.bind(window);
  window.__httpApiCalls = 0;
  // no plotter over the network: the page starts in demo mode, like the installed app away from the plotter's Wi-Fi
  window.fetch = (u, o) => { if (String(u).includes("/api/")) { window.__httpApiCalls++; (window.__urls = window.__urls || []).push(String(u)); return Promise.reject(new TypeError("Failed to fetch")); } return window.__realFetch(u, o); };
  Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: async o => { B.options = o; return device; } }, configurable: true });
});
await page.goto(base);
await until(page, () => document.getElementById("stateText").textContent === "Demo · Ready");
await page.click("#tab-settings");
check(await page.isVisible("#bleBtn"), "Connect by Bluetooth is offered when the browser supports it");
await page.click("#bleBtn");
await until(page, () => window.__ble.connects === 1 && /Bluetooth/.test(document.getElementById("aboutNote").textContent));
const opts = await page.evaluate(() => window.__ble.options);
check(opts.filters.some(f => f.namePrefix === "PenPlotter") && opts.optionalServices.includes("6e400001-b5a3-f393-e0a9-e50e24dcca9e"), "asks for plotters by name, with the plotter service");
check(await page.evaluate(() => window.__ble.mtuAsked) === 1, "asks the plotter how long a packet may be");
await page.waitForTimeout(1500);
const httpBefore = await page.evaluate(() => window.__httpApiCalls);
await page.waitForTimeout(1500);
const s1 = await page.evaluate(() => ({ lines: window.__ble.lines, http: window.__httpApiCalls, about: document.getElementById("aboutNote").textContent }));
check(s1.lines > 2 && s1.http === httpBefore, "after connecting, status polling goes over Bluetooth only (" + s1.lines + " lines, no HTTP)");
check(/Bluetooth \(PenPlotter Brave Otter\)/.test(s1.about) && /182-byte packets, last answer \d+ ms/.test(await page.textContent("#linkNote")), "the app says it is connected by Bluetooth, and to which plotter: " + s1.about);
check(await page.evaluate(() => window.__ble.maxNote > 100 && window.__ble.notes > window.__ble.lines), "replies longer than one packet are put back together");
// the first settings reply was lost: the app must still end up with the plotter's own (home top left), not demo mode's
await until(page, () => window.__S.settings && window.__S.settings.cfg !== undefined && window.__S.settings.homeDirY === 1, null, 20000);
check(true, "settings are fetched again after the first answer was lost, and home is the plotter's top left");
// jog
await page.click("#tab-control");
await page.click('#stepSeg [data-step="5"]');
await page.click('[aria-label^="Move right"]');
await until(page, () => document.getElementById("posX").textContent.trim() === "5.0");
check(true, "jogging works over Bluetooth");
check(await page.evaluate(() => window.__ble.quick > 5 && !window.__ble.slow), "requests are written without waiting for a response to each packet");
// a button press goes ahead of background checks: with replies held, queue four status checks and then a command
await page.evaluate(() => { window.__ble.hold = true; });
await page.waitForTimeout(300);
const order = await page.evaluate(async () => {
  const n0 = window.__ble.sample.length;
  const ps = [0, 1, 2, 3].map(() => window.__api.status().catch(() => {}));
  ps.push(window.__api.gcode("G4 P0").catch(() => {}));
  await new Promise(f => setTimeout(f, 200));
  window.__ble.hold = false;
  await Promise.all(ps);
  await new Promise(f => setTimeout(f, 200));
  return window.__ble.sample.slice(n0 - 1, n0 + 6);
});
const iCmd = order.findIndex(l => l.startsWith("@POST /api/gcode"));
check(iCmd >= 0 && iCmd <= 2, "a command goes ahead of queued status checks: " + order.map(l => l.slice(0, 22)).join(" | "));
// "is my last command done?": Sending while the command is on its way, then Moving, then Done
await page.click("#tab-control");
await until(page, () => /^Done/.test(document.getElementById("cmdState").textContent));
check(true, "the Move card says Done when nothing is waiting");
await page.evaluate(() => { window.__ble.hold = true; });
await page.click('[aria-label^="Move up"]');
await until(page, () => /Sending/.test(document.getElementById("cmdState").textContent) && document.getElementById("stateText").textContent === "Sending", null, 3000);
check(true, "while a command is on its way, the Move card and the header say Sending");
const seen = new Set();
await page.exposeFunction("__seen", t => seen.add(t.split(/[.…]/)[0]));
await page.evaluate(() => new MutationObserver(() => window.__seen(document.getElementById("cmdState").textContent)).observe(document.getElementById("cmdState"), {childList: true, subtree: true, characterData: true}));
await page.evaluate(() => { window.__ble.hold = false; });
await until(page, () => /^Done/.test(document.getElementById("cmdState").textContent), null, 8000);
check(seen.has("Done"), "when the plotter has finished, it says Done (" + [...seen].join(", ") + ")");
// Home goes to the plotter's home corner, top left; Go to max to the opposite one
await page.click('[aria-label^="Move right"]');
await until(page, () => window.__S.status.x > 0 && window.__S.status.state === "idle", null, 8000);
await page.click("#goHome");
await until(page, h => window.__S.status.x === 0 && window.__S.status.y === h && window.__S.status.state === "idle", areaH, 10000);
check(true, "Home goes to the top-left corner (X0 Y" + areaH + ")");
// the plotter goes out of range for a moment, then comes back by itself
await page.evaluate(() => { window.__ble.refuse = true; window.__ble.drop(); });
await page.waitForTimeout(2500);
await page.evaluate(() => { window.__ble.refuse = false; });
await until(page, () => window.__ble.connects >= 2, null, 9000);
const linesAt = await page.evaluate(() => window.__ble.lines);
await until(page, n => window.__ble.lines > n + 2, linesAt, 9000);
check(await page.evaluate(() => /Bluetooth/.test(document.getElementById("aboutNote").textContent)), "after a drop it reconnects without being asked and polling carries on");
// a multi-line job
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
const end = await page.evaluate(() => ({ job: window.__S.status.job, sample: window.__ble.sample, http: window.__httpApiCalls, maxWrite: window.__ble.maxWrite }));
check(end.job.total === total && end.job.done === total && end.job.errors === 0, "a " + total + "-line drawing uploaded and ran over Bluetooth: " + end.job.done + "/" + end.job.total);
const appends = end.sample.filter(l => l.startsWith("@POST /api/job/append"));
check(appends.length >= 1 && appends.every(l => l.includes("\\n")), "job chunks are sent as single lines with escaped newlines");
check(end.maxWrite <= 182 && end.maxWrite > 150, "no write is longer than one packet (longest " + end.maxWrite + " of 182 bytes)");
check(end.http === httpBefore, "nothing fell back to HTTP" + await page.evaluate(() => JSON.stringify((window.__urls || []).slice(-6))));
check(errors.length === 0, "no JavaScript errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(fails ? fails + " of " + count + " FAILED" : "all " + count + " Bluetooth-path checks passed");
process.exit(fails ? 1 : 0);
