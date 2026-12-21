// The app's Bluetooth (Web Bluetooth) path, with a pretend plotter bridged to the simulator. The pretend one behaves like
// src/ble_link.h: it takes writes no longer than one packet (MTU - 3), answers "@LINK" (and the older "@MTU") itself, passes
// "@..." lines on, gives a numbered request ("@#12 ...") its number back, and sends each reply in packet-sized notifications.
// Unlike the plotter it may answer out of order (B.delay delays chosen paths), which only numbered answers survive.
//   node test_web/ble.test.mjs http://localhost:8176
import { createRequire } from "module";
import { readFileSync } from "fs";
import { gzipSync, gunzipSync } from "zlib";
import { createHash } from "crypto";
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

// the public copy of the app's files (where an update comes from), answered from site/www with robots.txt changed
const WWW = new URL("../../site/www/", import.meta.url).pathname;
const wwwIndex = readFileSync(WWW + "index.txt", "utf8");
const robotsLine = wwwIndex.split("\n").find(l => l.endsWith(" /robots.txt"));
const newRobots = gzipSync(Buffer.concat([gunzipSync(readFileSync(WWW + "f/" + robotsLine.split(" ")[0])), Buffer.from("# over Bluetooth\n")]), { level: 9 });
const newRobotsFp = createHash("sha256").update(newRobots).digest("hex").slice(0, 16);
const newIndex = wwwIndex.replace(robotsLine, `${newRobotsFp} ${newRobots.length} 1 /robots.txt`);
// the simulator's app files back to the build's own (site/www), sending what is missing straight to the API
async function restoreApp(url) {
  const H2 = { "X-Requested-With": "plotter" };
  const b = await (await fetch(url + "/api/web/begin", { method: "POST", headers: H2, body: wwwIndex })).json();
  for (const f of b.need || []) await fetch(url + `/api/web/put?f=${f}&o=0`, { method: "POST", headers: H2, body: readFileSync(WWW + "f/" + f).toString("base64") });
  await fetch(url + "/api/web/commit", { method: "POST", headers: H2 });
}
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
await page.route("https://playground.axidesigns.com/penplotter/site/www/**", route => {
  const url = route.request().url(), H = { "Access-Control-Allow-Origin": "*" };
  if (url.endsWith("/index.txt")) return route.fulfill({ body: newIndex, contentType: "text/plain", headers: H });
  const name = url.split("/f/")[1];
  return route.fulfill({ body: name === newRobotsFp ? newRobots : readFileSync(WWW + "f/" + name), contentType: "application/octet-stream", headers: H });
});
await page.route("https://playground.axidesigns.com/penplotter/site/fw/**", route => route.fulfill({      // the same firmware as the simulator's ("dev")
  body: "0123456789abcdef 5000 dev\nboard rpipico2w\nlayout 1\napi 1\nappneeds 1\nworks 1 | the machine as built\nmanual - | other screws: set steps per mm\nno - | RP2040 boards\n", contentType: "text/plain", headers: { "Access-Control-Allow-Origin": "*" } }));
await page.addInitScript(() => {
  const MTU = 185, ROOM = MTU - 3;
  const B = window.__ble = { held: [], lines: 0, sample: [], maxWrite: 0, notes: 0, maxNote: 0, connects: 0, options: null, mtuAsked: 0, linkAsked: 0, stops: 0, delay: {},
    link: { interval: 7.5, asked: "accepted", burst: 3, burstMax: 5, changes: 0, changedAgo: 0, pause: 0, pauseWhat: "" } };
  const SVC = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
  const listeners = {};
  let notifying = false, connected = false, buf = "";
  const tx = {
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },      // as Chrome: the same object after a reconnect, listeners kept
    count(t) { return (listeners[t] || []).length; },
    removeEventListener(t, f) { listeners[t] = (listeners[t] || []).filter(g => g !== f); },
    async startNotifications() { notifying = true; },
  };
  window.__bleTx = tx;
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
    async writeValueWithoutResponse(data) {
      if (B.busyWrites > 0) { B.busyWrites--; throw new DOMException("GATT operation already in progress.", "NetworkError"); }      // as Chrome when an operation is under way
      B.quick = (B.quick || 0) + 1; return this.writeValueWithResponse(data, true);
    },
    async writeValueWithResponse(data, quick) {
      if (!quick) B.slow = (B.slow || 0) + 1;
      if (!connected) throw new Error("GATT Server is disconnected.");
      // like Chrome: one write at a time on a characteristic, each taking a moment
      if (B.writing) { B.overlaps = (B.overlaps || 0) + 1; throw new Error("GATT operation already in progress."); }
      B.writing = true;
      await new Promise(f => setTimeout(f, 3));
      B.writing = false;
      B.maxWrite = Math.max(B.maxWrite, data.byteLength);
      if (data.byteLength > ROOM) throw new Error("write longer than one packet: " + data.byteLength);
      buf += new TextDecoder().decode(data);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        B.lines++;
        if (B.sample.length < 5000) B.sample.push(raw.slice(0, 80));
        if (/^@(#\d+ )?POST \/api\/job\/append /.test(raw)) { B.appends = (B.appends || 0) + 1; if (!raw.includes("\\n")) B.appendsOneLine = (B.appendsOneLine || 0) + 1; }
        const tagged = /^@#(\d+) ([\s\S]*)$/.exec(raw), line = tagged ? "@" + tagged[2] : raw;
        const reply = t => notify(tagged ? "@#" + tagged[1] + " " + t.slice(1) : t);
        if (line === "@MTU") { B.mtuAsked++; reply('@200 {"mtu":' + MTU + "}\n"); continue; }
        if (line === "@LINK") { B.linkAsked++; reply("@200 " + JSON.stringify({ mtu: MTU, ids: 1, phy: 1, full: 0, stops: B.stops, ...B.link }) + "\n"); continue; }
        if (line === "@POST /api/stop") B.stops++;
        const m = /^@(\S+) (\S+)(?: ([\s\S]*))?$/.exec(line);
        if (!m) { notify("ERR only @ requests over Bluetooth\n"); continue; }
        const wait = B.delay[m[2]] || 0;
        const body = (m[3] || "").replace(/\\(.)/g, (_, ch) => (ch === "n" ? "\n" : ch));
        if (B.hold) { B.held.push(line); }
        if (line.startsWith("@GET /api/settings") && !B.lostSettings) { B.lostSettings = true; continue; }      // first one never answered
        window.__realFetch(m[2], { method: m[1], headers: { "X-Requested-With": "plotter" }, body: m[1] === "POST" ? body : undefined, cache: "no-store" })
          .then(async r => {
            let txt = await r.text();
            if (localStorage.getItem("fake.oldfw") && m[2] === "/api/status") { const j = JSON.parse(txt); delete j.cfg; txt = JSON.stringify(j); }      // firmware from before the settings mark
            const t = "@" + r.status + " " + txt + "\n"; if (wait) await new Promise(f => setTimeout(f, wait)); while (B.hold) await new Promise(f => setTimeout(f, 20)); reply(t); });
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
  // in range again: the plotter is heard advertising (Chrome fires advertisementreceived while watchAdvertisements runs)
  device.watchAdvertisements = async () => { B.watching = true; };
  device.unwatchAdvertisements = () => { B.watching = false; };
  B.advertise = () => { if (B.watching && device.onadvertisementreceived) device.onadvertisementreceived({ device }); };
  if (localStorage.getItem("fake.refuse")) B.refuse = true;
  B.drop = () => { connected = false; for (const f of device._l) f({}); };
  window.__realFetch = window.fetch.bind(window);
  window.__httpApiCalls = 0;
  // no plotter over the network: the page starts in demo mode, like the installed app away from the plotter's Wi-Fi
  window.fetch = (u, o) => { if (String(u).includes("/api/")) { window.__httpApiCalls++; (window.__urls = window.__urls || []).push(String(u)); return Promise.reject(new TypeError("Failed to fetch")); } return window.__realFetch(u, o); };
  Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: async o => { B.options = o; localStorage.setItem("fake.allowed", "1"); return device; }, ...(localStorage.getItem("fake.nogd") ? {} : { getDevices: async () => (localStorage.getItem("fake.allowed") ? [device] : []) }) }, configurable: true });
});
await page.goto(base);
await until(page, () => document.getElementById("stateText").textContent === "Demo");
check(await page.evaluate(() => document.getElementById("stateDot").className === "dot err"), "demo mode, no plotter: the pill says Demo with a red dot, not Ready");
await page.click("#tab-settings");
check(await page.isVisible("#bleBtn"), "Connect by Bluetooth is offered when the browser supports it");
await page.click("#bleBtn");
await until(page, () => window.__ble.connects === 1 && /Bluetooth/.test(document.getElementById("aboutNote").textContent));
const opts = await page.evaluate(() => window.__ble.options);
check(opts.filters.some(f => f.namePrefix === "PenPlotter") && opts.optionalServices.includes("6e400001-b5a3-f393-e0a9-e50e24dcca9e"), "asks for plotters by name, with the plotter service");
check(await page.evaluate(() => window.__ble.linkAsked >= 1 && window.__ble.mtuAsked === 0), "asks the plotter how long a packet may be, and how the link is doing (@LINK)");
await page.waitForTimeout(1500);
const httpBefore = await page.evaluate(() => window.__httpApiCalls);
await page.waitForTimeout(1500);
const s1 = await page.evaluate(() => ({ lines: window.__ble.lines, http: window.__httpApiCalls, about: document.getElementById("aboutNote").textContent }));
check(s1.lines > 2 && s1.http === httpBefore, "after connecting, status polling goes over Bluetooth only (" + s1.lines + " lines, no HTTP)");
check(/Bluetooth \(PenPlotter Brave Otter\)/.test(s1.about) && /talks every 7\.5 ms \(the phone took the fast link\), 182-byte packets, up to 5 at once, last answer \d+ ms/.test(await page.textContent("#linkNote")), "the app says it is connected by Bluetooth, to which plotter, and how the link is doing: " + s1.about + " / " + await page.textContent("#linkNote"));
check(await page.evaluate(() => window.__ble.sample.filter(l => l.startsWith("@") && !/^@(LINK|MTU)$/.test(l)).every(l => /^@#\d+ /.test(l))), "once the plotter says it numbers its answers, every request carries a number");
check(await page.evaluate(() => window.__ble.maxNote > 100 && window.__ble.notes > window.__ble.lines), "replies longer than one packet are put back together");
// the app's files: a newer release with one changed file, sent over Bluetooth
await until(page, () => /a newer one is out\. 1 file to send/.test(document.getElementById("appNote").textContent), null, 8000);
await page.click("#appUpdBtn");
await until(page, () => /up to date/.test(document.getElementById("appNote").textContent), null, 15000);
check((await (await fetch(base + "/robots.txt")).text()).includes("# over Bluetooth"), "the app on the plotter is updated over Bluetooth, only the changed file sent");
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
const iCmd = order.findIndex(l => /^@(#\d+ )?POST \/api\/gcode/.test(l));
check(iCmd >= 0 && iCmd <= 2, "a command goes ahead of queued status checks: " + order.map(l => l.slice(0, 26)).join(" | "));
// Stop does not wait: with a command still unanswered (its answer delayed 1.5 s), Stop goes out at once and its answer, which
// comes back first, is matched to it by number, and the command's later answer to the command
{
  const r = await page.evaluate(async () => {
    const B = window.__ble, n0 = B.sample.length, s0 = B.stops;
    B.delay = { "/api/gcode": 1500 };
    const t0 = performance.now();
    const g = window.__api.gcode("G4 P0").then(j => ({ j, t: performance.now() - t0 }), e => ({ e: String(e) }));
    await new Promise(f => setTimeout(f, 100));
    const st = await window.__api.stop().then(j => ({ j, t: performance.now() - t0 }), e => ({ e: String(e) }));
    const stoppedEarly = B.stops > s0;
    const gr = await g;
    B.delay = {};
    return { st, gr, stoppedEarly, lines: B.sample.slice(n0, n0 + 4) };
  });
  check(r.stoppedEarly && r.st.j && r.st.j.ok === true && r.st.t < 1000, "Stop goes out while a command is still unanswered and is answered first (" + Math.round(r.st.t || -1) + " ms): " + r.lines.join(" | "));
  check(r.gr.j && "accepted" in r.gr.j && r.gr.t >= 1500, "the command's own answer, which came later, went to the command: " + JSON.stringify(r.gr));
}
// Stop while a long command is still being written: it waits for that line to finish (two writes at once are refused, and
// two lines must not mix), then goes out
{
  const r = await page.evaluate(async () => {
    const B = window.__ble, o0 = B.overlaps || 0;
    const g = window.__api.gcode(Array(150).fill("G4 P0").join("\n")).then(j => j, e => ({ e: String(e) }));
    await new Promise(f => setTimeout(f, 5));
    const st = await window.__api.stop().then(j => j, e => ({ e: String(e) }));
    const gr = await g;
    return { st, gr, overlaps: (B.overlaps || 0) - o0 };
  });
  check(r.overlaps === 0 && r.st.ok === true && !r.gr.e, "Stop during a long write waits for that line, no write overlaps another: " + JSON.stringify(r));
}
// the phone changes the link later: the app notices within a poll or two, says so, and the About line follows
await page.evaluate(() => Object.assign(window.__ble.link, { interval: 45, changes: 1, changedAgo: 1 }));
await until(page, () => [...document.querySelectorAll("#toasts .toast")].some(t => /now talks every 45 ms \(was 7\.5 ms\), so buttons answer more slowly/.test(t.textContent)), null, 11000);
check(/talks every 45 ms .*the phone changed it once, last 1 s ago/.test(await page.textContent("#linkNote")), "when the phone slows the link the app says so, and the About line shows it: " + await page.textContent("#linkNote"));
await page.evaluate(() => Object.assign(window.__ble.link, { interval: 7.5, changes: 2, pause: 4800, pauseWhat: "web page" }));
await until(page, () => /longest hold-up in the plotter 4800 ms \(web page\)/.test(document.getElementById("linkNote").textContent), null, 11000);
check(true, "a long hold-up in the plotter is shown with its cause");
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
// it drops while a command waits for its answer: the command fails, and the app still reconnects by itself
await page.evaluate(() => { window.__ble.delay = { "/api/gcode": 3000 }; });
const pressed = page.evaluate(() => window.__api.gcode("M5").then(() => "answered", e => e.message));
await page.waitForTimeout(400);
await page.evaluate(() => { window.__ble.delay = {}; window.__ble.drop(); });
check(/lost the Bluetooth connection/.test(await pressed), "a command waiting when the link drops is told so at once: " + await pressed);
await until(page, () => window.__ble.connects >= 3, null, 6000);
const linesAt2 = await page.evaluate(() => window.__ble.lines);
await until(page, n => window.__ble.lines > n + 2, linesAt2, 9000);
check(await page.evaluate(() => /Bluetooth/.test(document.getElementById("aboutNote").textContent)), "after a drop with a command waiting it still reconnects by itself");
// after reconnecting, an answer longer than one packet still comes through (each packet read once, not once per connection so far)
const long = await page.evaluate(async () => { const t0 = performance.now(); try { const s = await window.__api.settings(); return {ok: !!s.name, ms: performance.now() - t0}; } catch (e) { return {ok: false, err: e.message}; } });
check(long.ok && long.ms < 2000, "after two reconnections, the settings (several packets) still arrive at once: " + JSON.stringify(long));
await page.evaluate(() => Object.assign(window.__ble.link, { drops: 2, dropWhy: 8, dropAgo: 3, dropAfter: 125, dropInterval: 30 }));
await until(page, () => /dropped 2 times since the plotter started, last 3 s ago after 2 min connected: the signal was lost \(timed out\) \(it was talking every 30 ms\)/.test(document.getElementById("linkNote").textContent), null, 11000);
check(/this phone last lost it \d+ s ago; the link then: talks every 7\.5 ms/.test(await page.textContent("#linkNote")), "the About line says why and when the link last dropped, from the plotter and from this phone: " + await page.textContent("#linkNote"));
await page.evaluate(() => { for (const k of ["drops", "dropWhy", "dropAgo", "dropAfter", "dropInterval"]) delete window.__ble.link[k]; });
// a multi-line job
await page.click("#tab-library");
await page.waitForSelector("#demos .tile");
await page.locator("#demos .tile button.open", { hasText: "Five rings" }).click();
await until(page, () => window.__S.doc && window.__S.doc.name === "Five rings");
for (const sw of await page.$$("#layers .layerbody .switch input")) if (await sw.isChecked()) await sw.evaluate(e => e.click());
await page.waitForTimeout(300);
const total = await page.evaluate(() => window.__S.plan.lines.length);
await page.click("#startBtn");
// its own drawing must start first: the USB test before this one draws the same rings, so its finished job already reads
// total === done (until 2026-12-21 a question that opened late was missed and that old job was taken for this one)
await until(page, () => !!document.querySelector("#dlg[open]") || (window.__S.status.job && window.__S.status.job.active), null, 10000);
if (await page.locator("#dlg[open]").count()) await page.click("#dlgBtns .primary");
await until(page, () => window.__S.status.job && window.__S.status.job.active, null, 30000);
await until(page, n => window.__S.status.job.total === n && window.__S.status.job.done === n && window.__S.status.state === "idle", total, 240000);
const end = await page.evaluate(() => ({ job: window.__S.status.job, sample: window.__ble.sample, http: window.__httpApiCalls, maxWrite: window.__ble.maxWrite }));
check(end.job.total === total && end.job.done === total && end.job.errors === 0, "a " + total + "-line drawing uploaded and ran over Bluetooth: " + end.job.done + "/" + end.job.total);
const ap = await page.evaluate(() => [window.__ble.appends || 0, window.__ble.appendsOneLine || 0]);
check(ap[0] >= 1 && ap[1] <= 1, "job chunks are sent as single lines with escaped newlines (" + ap[0] + " chunks, " + ap[1] + " of one line)");
check(end.maxWrite <= 182 && end.maxWrite > 150, "no write is longer than one packet (longest " + end.maxWrite + " of 182 bytes)");
check(end.http === httpBefore, "nothing fell back to HTTP" + await page.evaluate(() => JSON.stringify((window.__urls || []).slice(-6))));
// opened again later: a plotter picked before is connected without a tap
await page.reload();
await until(page, () => window.__ble && window.__ble.connects === 1 && window.__ble.lines > 2 && !/Demo/.test(document.getElementById("stateText").textContent), null, 8000);
check(true, "when the app opens it reconnects to the plotter picked before, without a tap");
// a command never waits behind a request whose answer has not come (2026-12-20: moves started 5 to 30 s late)
await page.evaluate(() => { window.__ble.delay = { "/api/settings": 6000 }; window.__ble.sentAt = {}; });
const timing = await page.evaluate(async () => {
  const slow = window.__api.settings().catch(() => {});      // its answer takes 6 s
  await new Promise(r => setTimeout(r, 200));
  const t0 = performance.now(), n0 = window.__ble.lines;
  const r = await window.__api.gcode("M5");
  const took = performance.now() - t0;
  await slow;
  return { took, ok: !!r };
});
await page.evaluate(() => { window.__ble.delay = {}; });
// the phone says "GATT operation already in progress" a few times: the app waits and tries again instead of failing
const busyOk = await page.evaluate(async () => { window.__ble.busyWrites = 3; try { return !!(await window.__api.gcode("M5")); } catch (e) { return e.message; } });
check(busyOk === true && await page.evaluate(() => window.__ble.busyWrites === 0),"a write the phone refuses as busy (operation in progress) is tried again: " + busyOk);
check(timing.ok && timing.took < 1500,"a command goes out and is answered while a slow request is still waiting (" + Math.round(timing.took) + " ms, not 6 s)");
// firmware from before the settings mark, and the first settings fetch after connecting goes unanswered (2026-12-20, from a
// phone's log): the app must not keep the demo's settings
await page.evaluate(() => localStorage.setItem("fake.oldfw", "1"));
await page.reload();
const plotterName = (await (await fetch(base + "/api/settings")).json()).name;
await until(page, () => window.__ble && window.__ble.connects === 1 && window.__S.status && document.getElementById("stateDot").className === "dot warn" && document.getElementById("stateText").textContent === "Demo", null, 7000);
check(true, "connected, the plotter's settings not read yet: the pill says Demo with a yellow dot");
await until(page, n => window.__S.settings && window.__S.settings.name === n && /^ble /.test(window.__S.settingsFrom || ""), plotterName, 16000);      // 8 s unanswered, then the next look
check(true, "older firmware, first settings fetch lost: the plotter's own settings replace the demo's");
await until(page, () => document.getElementById("stateDot").className === "dot ok" && document.getElementById("stateText").textContent === "Ready", null, 3000);
check(true, "settings read: the pill turns green and says Ready");
await page.evaluate(() => localStorage.removeItem("fake.oldfw"));
// out of range when the app opens, then back: connected the moment it is heard advertising, not at the next try
await page.evaluate(() => localStorage.setItem("fake.refuse", "1"));
await page.reload();
await until(page, () => window.__ble && window.__ble.watching && document.getElementById("stateText").textContent === "Demo", null, 8000);
const heardMs = await page.evaluate(async () => {
  await new Promise(r => setTimeout(r, 400));      // between tries
  window.__ble.refuse = false;
  const t0 = performance.now();
  window.__ble.advertise();
  while (!(window.__ble.connects >= 1 && document.getElementById("stateDot").className !== "dot err") && performance.now() - t0 < 2500) await new Promise(r => setTimeout(r, 20));
  return performance.now() - t0;
});
check(heardMs < 1200, "plotter back in range: connected as soon as it is heard advertising (" + Math.round(heardMs) + " ms, the next try was 3 s away)");
await page.evaluate(() => localStorage.removeItem("fake.refuse"));
// a browser that cannot reconnect by itself (Chrome on Android without its two flags): says so, does not fail silently
await page.evaluate(() => localStorage.setItem("fake.nogd", "1"));
await page.reload();
await until(page, () => /two flags/.test(document.getElementById("bannerText").textContent), null, 8000);
await until(page, () => (localStorage.getItem("pp.diag") || "").includes("does not let a page reconnect by itself"), null, 3000);
check(true, "no getDevices: the notice and the log say auto-connect needs Chrome's two flags");
await page.evaluate(() => localStorage.removeItem("fake.nogd"));
await restoreApp(base);     // put the plotter's app back as it was, for the tests after this one
check(errors.length === 0, "no JavaScript errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(fails ? fails + " of " + count + " FAILED" : "all " + count + " Bluetooth-path checks passed");
process.exit(fails ? 1 : 0);
