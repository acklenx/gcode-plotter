// One API, four ways to reach a plotter:
//   http   - the page is served by the plotter itself (or the simulator)
//   serial - Web Serial over USB (hosted copy of the page, Chrome/Edge)
//   ble    - Web Bluetooth (hosted copy of the page, Chrome/Edge): the phone stays on its own network
//   demo   - no plotter: an in-browser pretend one, so the app is still usable
import {emit, sleep} from "./util.js";
import {DemoPlotter} from "./demo.js";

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
class LineLink {
  constructor(name) { this.name = name; this.waiters = []; this.queue = []; this.busy = false; this.buf = ""; this.ms = 0; }
  feed(text) {
    this.buf += text;
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line[0] === "@" && this.waiters.length) this.waiters.shift()(line);
    }
  }
  closed() {
    for (const w of this.waiters.splice(0)) w(null);
    // gone for good (cable out, or Bluetooth not back after a minute): demo mode, whose notice bar offers to connect again
    if (link === this) { link = null; demo = demo || new DemoPlotter(); conn.mode = "demo"; conn.label = "Demo"; emit("conn"); }
  }
  // One line out, the next "@..." line back; one at a time, as the reply carries no id. Background checks (low) wait behind
  // everything else, so a button press never queues behind status polls: it waits at most for the one already on its way.
  ask(text, ms = 8000, low = false) {
    return new Promise((res, rej) => {
      const job = {text, ms, res, rej, low};
      const at = low ? -1 : this.queue.findIndex(j => j.low);
      if (at < 0) this.queue.push(job); else this.queue.splice(at, 0, job);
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
    let waiter, timer;
    const t0 = performance.now();
    const reply = new Promise((res, rej) => {
      waiter = line => { clearTimeout(timer); line === null ? rej(new Error("lost the " + this.name + " connection")) : res(line); };
      // if no answer comes, give up on this one only: later answers must not be matched to it
      timer = setTimeout(() => { drop(); rej(new Error("no answer over " + this.name)); }, ms);
    });
    const drop = () => { const i = this.waiters.indexOf(waiter); if (i >= 0) this.waiters.splice(i, 1); };
    this.waiters.push(waiter);
    try { await this.write(text + "\n"); }
    catch (e) { clearTimeout(timer); drop(); reply.catch(() => {}); throw e; }      // never sent: no answer is coming for it
    const line = await reply;
    this.ms = Math.round(performance.now() - t0);      // how long the last request took, sent and answered
    return line;
  }
  async request(method, path, body) {
    const esc = (body || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n");
    const low = method === "GET" && (path === "/api/status" || path.startsWith("/api/log"));
    const line = await this.ask(`@${method} ${path}${esc ? " " + esc : ""}`, 8000, low);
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
    this.tx.addEventListener("characteristicvaluechanged", e => this.feed(dec.decode(e.target.value, {stream: true})));
    await this.tx.startNotifications();
    await this.measure();
  }
  // Out of range or the plotter restarted: answer what was waiting with an error, then keep trying to get it back
  // (a device the user has picked can be reconnected without asking again). The app shows "Lost the connection" meanwhile.
  async lost() {
    for (const w of this.waiters.splice(0)) w(null);
    if (this.dropped || link !== this || this.retrying) return;
    this.retrying = true;
    for (let i = 0; i < 30 && link === this && !this.dropped; i++) {
      try { await this.attach(); this.retrying = false; return; } catch (e) { await sleep(2000); }
    }
    this.retrying = false;
    this.closed();
  }
  // The plotter takes each write as it comes, so no write may be longer than one packet. It says how long that is.
  async measure() {
    try {
      const line = await this.ask("@MTU", 4000);
      const m = /"mtu":(\d+)/.exec(line);
      if (m) this.room = Math.max(20, Math.min(+m[1] - 3, 509));
    } catch (e) { /* older firmware: stay at the smallest packet */ }
  }
  async write(text) {
    const bytes = new TextEncoder().encode(text);
    // without a response when the plotter offers it: no round trip per packet (its queue holds far more than one request)
    const quick = this.rx.properties && this.rx.properties.writeWithoutResponse && this.rx.writeValueWithoutResponse;
    for (let i = 0; i < bytes.length; i += this.room) {
      const part = bytes.slice(i, i + this.room);
      await (quick ? this.rx.writeValueWithoutResponse(part) : this.rx.writeValueWithResponse(part));
    }
  }
  disconnect() { this.dropped = true; if (this.device.gatt.connected) this.device.gatt.disconnect(); }
}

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
  linkInfo: () => (conn.mode === "ble" && link ? `${link.room}-byte packets, last answer ${link.ms} ms` : ""),
  canBluetooth: () => !!(navigator.bluetooth && window.isSecureContext),
  async connectBluetooth() {
    const device = await navigator.bluetooth.requestDevice({filters: [{namePrefix: "PenPlotter"}, {services: [BLE_SERVICE]}], optionalServices: [BLE_SERVICE]});
    const l = new BleLink(device);
    try { await l.open(); } catch (e) { l.disconnect(); throw e; }
    return use(l, "ble", "Bluetooth" + (device.name ? " (" + device.name + ")" : ""));
  },
  status: () => request("GET", "/api/status"),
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
