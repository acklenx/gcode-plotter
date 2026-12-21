// One API, four ways to reach a plotter:
//   http   - the page is served by the plotter itself (or the simulator)
//   serial - Web Serial over USB (hosted copy of the page, Chrome/Edge)
//   ble    - Web Bluetooth (hosted copy of the page, Chrome/Edge): the phone stays on its own network
//   demo   - no plotter: an in-browser pretend one, so the app is still usable
import {emit, sleep} from "./util.js";
import {DemoPlotter} from "./demo.js";
import * as diag from "./diag.js";

export const conn = {mode: "none", label: ""};
// Commands sent and not yet answered (reading status, log and settings is not counted): the app shows "Sending" while this is above 0.
export const pending = {n: 0};
let demo = null, link = null;      // link: the USB or Bluetooth connection, when that is how the plotter is reached

async function httpRequest(method, path, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const opts = {method, cache: "no-store", signal: ctl.signal, headers: {"X-Requested-With": "plotter"}};
    if (method === "POST") { opts.body = body || ""; opts.headers["Content-Type"] = "text/plain"; }
    const r = await fetch(path, opts);
    let json = null;
    try { json = await r.json(); } catch (e) { /* not json */ }
    return {code: r.status, json};
  } finally { clearTimeout(timer); }
}

// Both cable and radio carry the same text lines: "@METHOD path body" out (newlines in the body escaped),
// "@code json" back. Anything else coming back (G-code replies, start-up text) is ignored.
// Requests that must not wait: they go out at once, ahead of anything queued and, when the plotter numbers its answers, even
// while another request is still on its way. (Over Bluetooth the plotter also acts on Stop and M112 the moment they arrive.)
export const urgent = (method, path, body) => method === "POST" && (path === "/api/stop" || path === "/api/pause" || path === "/api/resume" ||
  (path === "/api/gcode" && /^\s*M112(?![0-9])/i.test(body || "")));

class LineLink {
  constructor(name) { this.name = name; this.waiters = []; this.queue = []; this.busy = false; this.buf = ""; this.ms = 0; this.ids = false; this.seq = 0; }
  feed(text) {
    this.buf += text;
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line[0] !== "@") continue;
      // "@#12 200 {...}" answers request 12 only; an answer without a number goes to the oldest request without one
      const m = /^@#(\d+) (.*)$/.exec(line);
      const k = m ? this.waiters.findIndex(w => w.id === +m[1]) : this.waiters.findIndex(w => w.id === null);
      if (k >= 0) this.waiters.splice(k, 1)[0].fn(m ? "@" + m[2] : line);
    }
  }
  closed() {
    for (const w of this.waiters.splice(0)) w.fn(null);
    // gone for good (cable out, or Bluetooth not back after a minute): demo mode, whose notice bar offers to connect again
    if (link === this) { link = null; demo = demo || new DemoPlotter(); conn.mode = "demo"; conn.label = "Demo"; emit("conn"); }
  }
  // One line out, its "@..." answer back. Without numbers one at a time, as an answer is matched by order; background checks (low)
  // wait behind everything else, so a button press never queues behind status polls. Urgent ones go first, and with numbers at once.
  // With numbered answers ("@#n", every firmware since 2026-12-19) a command goes out at once, even while an earlier request
  // is still waiting for its answer: before 2026-12-20 a button press waited behind it, up to 8 s for each unanswered one
  // (a phone's log: moves starting 5 to 30 s late). Background checks still go one at a time, behind everything else.
  ask(text, ms = 8000, prio = "normal") {
    if (prio !== "low" && this.ids) return this.once(text, ms);
    return new Promise((res, rej) => {
      const job = {text, ms, res, rej, low: prio === "low"};
      if (prio === "urgent") this.queue.unshift(job);
      else {
        const at = job.low ? -1 : this.queue.findIndex(j => j.low);
        if (at < 0) this.queue.push(job); else this.queue.splice(at, 0, job);
      }
      this.pump();
    });
  }
  pump() {
    if (this.busy || !this.queue.length) return;
    this.busy = true;
    const job = this.queue.shift();
    this.once(job.text, job.ms).then(job.res, job.rej).finally(() => { this.busy = false; this.pump(); });
  }
  async once(text, ms) {
    const id = this.ids ? ++this.seq : null;
    if (id !== null) text = "@#" + id + " " + text.slice(1);
    let waiter, timer;
    const t0 = performance.now();
    const reply = new Promise((res, rej) => {
      waiter = {id, fn: line => { clearTimeout(timer); line === null ? rej(new Error("lost the " + this.name + " connection")) : res(line); }};
      // if no answer comes, give up on this one only: later answers must not be matched to it
      timer = setTimeout(() => { drop(); diag.log("slow", `no answer over ${this.name} to ${text.slice(0, 48)} after ${ms / 1000} s (${this.queue.length} more waiting)`); rej(new Error("no answer over " + this.name)); }, ms);
    });
    const drop = () => { const i = this.waiters.indexOf(waiter); if (i >= 0) this.waiters.splice(i, 1); };
    this.waiters.push(waiter);
    // one line is written whole before the next starts: Chrome refuses a second Bluetooth write while one is under way, and the
    // plotter cuts lines from the bytes as they come, so two lines must not mix. An urgent line goes right after the current one.
    const w = (this.wlock || Promise.resolve()).then(() => this.write(text + "\n"));
    this.wlock = w.catch(() => {});
    try { await w; }
    catch (e) { clearTimeout(timer); drop(); reply.catch(() => {}); throw e; }      // never sent: no answer is coming for it
    const line = await reply;
    this.ms = Math.round(performance.now() - t0);      // how long the last request took, sent and answered
    return line;
  }
  async request(method, path, body) {
    const esc = (body || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n");
    const low = method === "GET" && (path === "/api/status" || path.startsWith("/api/log") || path.startsWith("/api/devlog"));      // behind any command
    const line = await this.ask(`@${method} ${path}${esc ? " " + esc : ""}`, 8000, urgent(method, path, body) ? "urgent" : low ? "low" : "normal");
    const sp = line.indexOf(" ");
    let json = null;
    try { json = JSON.parse(line.slice(sp + 1)); } catch (e) { /* not json */ }
    return {code: +line.slice(1, sp), json};
  }
}

class SerialLink extends LineLink {
  constructor(port) { super("USB"); this.port = port; }
  async open() {
    await this.port.open({baudRate: 115200});
    this.writer = this.port.writable.getWriter();
    this.readLoop();
    await sleep(300);
  }
  write(text) { return this.writer.write(new TextEncoder().encode(text)); }
  async readLoop() {
    const dec = new TextDecoder();
    const reader = this.port.readable.getReader();
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        this.feed(dec.decode(value, {stream: true}));
      }
    } catch (e) { /* unplugged */ }
    this.closed();
  }
}

// Bluetooth LE (Chrome/Edge on Android, ChromeOS, Windows, macOS; needs the page over https). The plotter offers the
// "Nordic UART" service: requests are written to RX, replies arrive as notifications on TX (src/ble_link.h).
export const BLE_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const BLE_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e", BLE_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
class BleLink extends LineLink {
  constructor(device) { super("Bluetooth"); this.device = device; this.room = 20; }
  async open() {
    this.device.addEventListener("gattserverdisconnected", () => this.lost());
    await this.attach();
  }
  async attach() {
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(BLE_SERVICE);
    this.rx = await svc.getCharacteristic(BLE_RX);
    this.tx = await svc.getCharacteristic(BLE_TX);
    const dec = new TextDecoder();
    this.buf = "";
    // one listener per link: a retry on a connection that is still open gets the same characteristic back
    if (this.onNote) this.tx.removeEventListener("characteristicvaluechanged", this.onNote);
    this.onNote = e => this.feed(dec.decode(e.target.value, {stream: true}));
    this.tx.addEventListener("characteristicvaluechanged", this.onNote);
    await this.tx.startNotifications();
    await this.measure();
  }
  // Out of range or the plotter restarted: answer what was waiting with an error, then keep trying to get it back
  // (a device the user has picked can be reconnected without asking again). The app shows "Lost the connection" meanwhile.
  async lost() {
    saveDrop(this);
    diag.log("link", `Bluetooth lost (${this.waiters.length} answers and ${this.queue.length} requests waiting); trying to reconnect`);
    for (const w of this.waiters.splice(0)) w.fn(null);
    this.queue.splice(0).forEach(j => j.rej(new Error("lost the Bluetooth connection")));
    if (this.dropped || link !== this || this.retrying) return;
    this.retrying = true;
    for (let i = 0; i < 30 && link === this && !this.dropped; i++) {
      try { await this.attach(); this.retrying = false; diag.log("link", `Bluetooth back after ${i + 1} tries`); return; } catch (e) { await sleep(2000); }
    }
    this.retrying = false;
    if (link !== this) return;
    diag.log("link", "Bluetooth did not come back after 30 tries: demo mode, still looking every 5 s");
    this.closed();
    // in demo mode meanwhile, but still looking for it: back on Bluetooth by itself the moment it is in range again
    this.comeBack();
  }
  async comeBack() {
    while (!this.dropped && conn.mode === "demo" && !link) {
      await sleep(5000);
      if (this.dropped || conn.mode !== "demo" || link) return;
      try { await this.attach(); await use(this, "ble", bleLabel(this.device)); diag.log("link", "Bluetooth found again: connected"); emit("autoconnected"); return; } catch (e) { /* not yet */ }
    }
  }
  // The plotter takes each write as it comes, so no write may be longer than one packet. It says how long that is, and how the
  // link is doing ("@LINK"; older firmware knows only "@MTU"). Asked again every 5 s: the phone may change the link at any time.
  async measure() {
    this.ids = false;
    this.info = null;      // a new connection: nothing it says is a change from the last one
    try {
      const line = await this.ask("@LINK", 4000);
      const j = JSON.parse(line.slice(line.indexOf(" ") + 1));
      if (!j.mtu) throw new Error("no @LINK");
      this.take(j);
      this.ids = !!j.ids;
    } catch (e) {
      try {
        const line = await this.ask("@MTU", 4000);
        const m = /"mtu":(\d+)/.exec(line);
        if (m) this.room = Math.max(20, Math.min(+m[1] - 3, 509));
      } catch (e2) { /* older still: stay at the smallest packet */ }
      return;
    }
    clearInterval(this.tick);
    this.tick = setInterval(async () => {
      if (link !== this || this.dropped) { clearInterval(this.tick); return; }
      try { const line = await this.ask("@LINK", 4000, "low"); this.take(JSON.parse(line.slice(line.indexOf(" ") + 1))); } catch (e) { /* next time */ }
    }, 5000);
  }
  take(j) {
    const was = this.info;
    this.info = j;
    this.room = Math.max(20, Math.min(j.mtu - 3, 509));
    // a change the phone made by itself (the plotter counts those), not the fast link it asked for coming into force
    if (was && was.interval && j.interval && was.interval !== j.interval && (j.changes || 0) > (was.changes || 0)) emit("linkchange", {from: was.interval, to: j.interval});
    emit("linkinfo");
  }
  async write(text) {
    const bytes = new TextEncoder().encode(text);
    // without a response when the plotter offers it: no round trip per packet (its queue holds far more than one request)
    const quick = this.rx.properties && this.rx.properties.writeWithoutResponse && this.rx.writeValueWithoutResponse;
    for (let i = 0; i < bytes.length; i += this.room) {
      const part = bytes.slice(i, i + this.room);
      // "GATT operation already in progress": the phone has an operation of its own under way. Wait a moment and try again; if it
      // never clears (2026-12-21: after the app came back from the background every status failed this way for minutes), start the
      // connection afresh, which the reconnect after a drop then does by itself.
      for (let t = 0; ; t++) {
        try { await (quick ? this.rx.writeValueWithoutResponse(part) : this.rx.writeValueWithResponse(part)); break; }
        catch (e) {
          if (!/in progress/i.test(e.message || "")) throw e;
          if (t >= 10) { diag.log("link", "Bluetooth stuck (an operation in progress for over a second): reconnecting"); try { this.device.gatt.disconnect(); } catch (x) { /* gone */ } throw e; }
          await sleep(100);
        }
      }
    }
  }
  disconnect() { this.dropped = true; clearInterval(this.tick); if (this.device.gatt.connected) this.device.gatt.disconnect(); }
}

// What the About line says about a Bluetooth link: how often the phone and the plotter talk (and whether the phone took the
// short interval the plotter asked for), the packet size, how many packets went out at once, the last round trip, and the
// longest the plotter's main loop was held up lately, and by what.
export function bleText(l, history = true) {
  const j = l.info, parts = [];
  if (j && j.interval) parts.push(`talks every ${j.interval} ms` + (j.asked === "accepted" ? " (the phone took the fast link)" : j.asked === "refused" ? " (the phone refused the fast link)" : j.asked === "waiting" ? " (fast link asked for)" : ""));
  if (j && j.changes) parts.push(`the phone changed it ${j.changes === 1 ? "once" : j.changes + " times"}, last ${ago(j.changedAgo)}`);
  parts.push(`${l.room}-byte packets` + (j && j.burstMax ? `, up to ${j.burstMax} at once` : ""));
  parts.push(`last answer ${l.ms} ms`);
  if (j && j.pause >= 50) parts.push(`longest hold-up in the plotter ${j.pause} ms (${j.pauseWhat})`);
  if (j && j.drops) parts.push(`dropped ${j.drops === 1 ? "once" : j.drops + " times"} since the plotter started, last ${ago(j.dropAgo)} after ${dur(j.dropAfter)} connected: ${dropWhy(j.dropWhy)}` +
    (j.dropInterval ? ` (it was talking every ${j.dropInterval} ms)` : ""));
  const d = history && lastDrop();
  if (d) parts.push(`this phone last lost it ${ago(Math.round((Date.now() - d.at) / 1000))}` + (d.text ? `; the link then: ${d.text}` : ""));
  return parts.join(", ");
}
// Why the link dropped, from the Bluetooth reason code the plotter saw
const WHY = {0x08: "the signal was lost (timed out)", 0x13: "the phone ended it", 0x16: "the plotter ended it", 0x3e: "the link failed as it started",
  0x22: "the phone stopped answering a link change", 0x28: "the radios lost their timing", 0x3b: "the phone refused the link settings", 0x1f: "no reason given"};
export const dropWhy = c => WHY[c] || "Bluetooth reason 0x" + (c | 0).toString(16);
const dur = s => (s < 90 ? s + " s" : s < 5400 ? Math.round(s / 60) + " min" : Math.round(s / 3600) + " h");
// The link as it was when it dropped, kept in this phone (the last ten), so it can be read after reconnecting or a reload
function saveDrop(l) {
  try {
    const all = JSON.parse(localStorage.getItem("pp.bleDrops") || "[]");
    all.push({at: Date.now(), text: l.info ? bleText({info: Object.assign({}, l.info, {drops: 0}), room: l.room, ms: l.ms}, false) : "", info: l.info || null});
    localStorage.setItem("pp.bleDrops", JSON.stringify(all.slice(-10)));
  } catch (e) { /* private mode */ }
}
function lastDrop() {
  try { const all = JSON.parse(localStorage.getItem("pp.bleDrops") || "[]"); return all[all.length - 1] || null; } catch (e) { return null; }
}
const bleLabel = d => "Bluetooth" + (d.name ? " (" + d.name + ")" : "");
const ago = s => (s < 90 ? s + " s ago" : Math.round(s / 60) + " min ago");

async function use(l, mode, label) {
  const old = link;
  link = l;
  if (old && old !== l && old.disconnect) old.disconnect();
  conn.mode = mode;
  conn.label = label;
  const s = await request("GET", "/api/status");
  emit("conn");
  return s;
}

async function request(method, path, body) {
  const counted = method === "POST";      // commands (moves, pen, stop, saving): what "Sending" is about
  if (!counted) return requestNow(method, path, body);
  pending.n++;
  emit("pending");
  try { return await requestNow(method, path, body); }
  finally { pending.n--; emit("pending"); }
}

async function requestNow(method, path, body) {
  let res;
  if (conn.mode === "http") res = await httpRequest(method, path, body);
  else if ((conn.mode === "serial" || conn.mode === "ble") && link) res = await link.request(method, path, body);
  else if (conn.mode === "demo") res = demo.request(method, path, body);
  else throw new Error("not connected");
  if (res.code >= 400 || !res.json) {
    const e = new Error((res.json && res.json.error) || "The plotter answered with error " + res.code);
    e.code = res.code;
    throw e;
  }
  return res.json;
}

export const api = {
  // Find a plotter: same origin first, otherwise fall back to the demo.
  async connect() {
    try {
      const r = await httpRequest("GET", "/api/status");
      if (r.code === 200 && r.json && "state" in r.json) { conn.mode = "http"; conn.label = "Wi-Fi"; emit("conn"); return; }
    } catch (e) { /* no plotter here */ }
    demo = demo || new DemoPlotter();
    conn.mode = "demo";
    conn.label = "Demo";
    emit("conn");
  },
  canUsb: () => "serial" in navigator,
  async connectUsb() {
    const port = await navigator.serial.requestPort({filters: [{usbVendorId: 0x2e8a}]});
    const l = new SerialLink(port);
    await l.open();
    return use(l, "serial", "USB");
  },
  // for the About line: how the link is doing ("" when there is nothing to say)
  linkInfo: () => (conn.mode === "ble" && link ? bleText(link) : ""),
  canBluetooth: () => !!(navigator.bluetooth && window.isSecureContext),
  async connectBluetooth() {
    const device = await navigator.bluetooth.requestDevice({filters: [{namePrefix: "PenPlotter"}, {services: [BLE_SERVICE]}], optionalServices: [BLE_SERVICE]});
    const l = new BleLink(device);
    try { await l.open(); } catch (e) { l.disconnect(); throw e; }
    try { localStorage.setItem("pp.bleId", device.id); } catch (e) { /* private mode */ }
    return use(l, "ble", bleLabel(device));
  },
  // A plotter picked before is reconnected without asking (where the browser lets a page see the devices it may use again):
  // tried when the app opens without a plotter on Wi-Fi, and again every few seconds while it stays in demo mode.
  // Chrome on Android (155, 2026-12) keeps getDevices() behind two flags, so there it cannot happen until they are on: until
  // 2026-12-20 the app gave up without a word, and a phone never reconnected by itself. Now it says why (autoBle, the log and the
  // demo notice), and where the browser can, it connects the moment the plotter is heard advertising, not at the next try.
  autoBle: "",      // "" may work, "flags" the browser needs the two flags, "none" no plotter remembered yet
  async autoBluetooth() {
    if (!api.canBluetooth()) return false;
    if (!navigator.bluetooth.getDevices) {
      if (api.autoBle !== "flags") diag.log("link", "Bluetooth auto-connect: this browser does not let a page reconnect by itself (Chrome: turn on chrome://flags #enable-experimental-web-platform-features and #enable-web-bluetooth-new-permissions-backend)");
      api.autoBle = "flags";
      emit("autoble");
      return false;
    }
    let devices;
    try { devices = (await navigator.bluetooth.getDevices()).filter(d => /^PenPlotter/.test(d.name || "")); } catch (e) { diag.log("link", "Bluetooth auto-connect: getDevices failed: " + e.message); return false; }
    if (!devices.length) {
      if (api.autoBle !== "none") diag.log("link", "Bluetooth auto-connect: the browser remembers no plotter yet; connect once with the button");
      api.autoBle = "none";
      emit("autoble");
      return false;
    }
    api.autoBle = "";
    emit("autoble");
    let last = null;
    try { last = localStorage.getItem("pp.bleId"); } catch (e) { /* private mode */ }
    devices.sort((a, b) => (b.id === last) - (a.id === last));
    diag.detail("link", `Bluetooth auto-connect: trying ${devices.map(d => d.name).join(", ")}`);
    let busy = false;
    const tryOne = async (device, why) => {
      if (busy || conn.mode !== "demo" || link) return false;
      busy = true;
      const l = new BleLink(device), t0 = performance.now();
      try { await l.open(); await use(l, "ble", bleLabel(device)); diag.log("link", `Bluetooth auto-connect: connected to ${device.name} (${why}, ${Math.round(performance.now() - t0)} ms)`); return true; }
      catch (e) { l.disconnect(); return false; }
      finally { busy = false; }
    };
    // heard advertising: it is in range and on, so connect now (a connect to a device out of range can hang for many seconds)
    let heard = null;
    const heardIt = new Promise(res => { heard = res; });
    for (const device of devices) {
      if (!device.watchAdvertisements) continue;
      device.onadvertisementreceived = async () => { if (await tryOne(device, "heard it advertising")) heard(true); };
      device.watchAdvertisements().catch(() => {});
    }
    const stopWatching = () => { for (const d of devices) { d.onadvertisementreceived = null; if (d.unwatchAdvertisements) try { d.unwatchAdvertisements(); } catch (e) { /* ok */ } } };
    for (let round = 0; conn.mode === "demo" && !link; round++) {
      for (const device of devices) if (await tryOne(device, round ? `try ${round + 1}` : "first try")) { stopWatching(); return true; }
      if (await Promise.race([heardIt, sleep(round < 6 ? 3000 : 15000).then(() => false)])) { stopWatching(); return true; }
    }
    stopWatching();
    return conn.mode === "ble";      // connected while the loop was between tries
  },
  status: () => request("GET", "/api/status"),
  // the web app's files on the plotter (appupdate.js): not counted as commands, so the Move card does not say "Sending"
  web: (method, path, body) => requestNow(method, path, body),
  log: since => request("GET", "/api/log?since=" + since),
  settings: () => request("GET", "/api/settings"),
  saveSettings: obj => request("POST", "/api/settings", Object.entries(obj).map(([k, v]) => k + "=" + v).join("\n")),
  resetSettings: () => request("POST", "/api/settings/reset"),
  restart: () => request("POST", "/api/restart"),
  gcode: lines => request("POST", "/api/gcode", [].concat(lines).join("\n")),
  stop: () => request("POST", "/api/stop"),
  pause: () => request("POST", "/api/pause"),
  resume: () => request("POST", "/api/resume"),
  // Copy a whole drawing to the plotter, then start it. onProgress(0..1).
  async runJob(name, lines, onProgress) {
    await request("POST", "/api/job/begin", name);
    try {
      const max = conn.mode === "serial" || conn.mode === "ble" ? 900 : 3000;
      let i = 0;
      while (i < lines.length) {
        const chunk = [];
        let size = 0;
        while (i < lines.length && size < max) { chunk.push(lines[i]); size += lines[i].length + 1; i++; }
        await request("POST", "/api/job/append", chunk.join("\n"));
        if (onProgress) onProgress(i / lines.length);
      }
      await request("POST", "/api/job/start");
    } catch (e) {
      try { await request("POST", "/api/job/cancel"); } catch (e2) { /* ignore */ }
      throw e;
    }
  },
};
