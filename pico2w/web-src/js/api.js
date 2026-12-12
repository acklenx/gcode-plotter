// One API, three ways to reach a plotter:
//   http   - the page is served by the plotter itself (or the simulator)
//   serial - Web Serial over USB (hosted copy of the page, Chrome/Edge)
//   demo   - no plotter: an in-browser pretend one, so the app is still usable
import {emit, sleep} from "./util.js";
import {DemoPlotter} from "./demo.js";

export const conn = {mode: "none", label: ""};
let demo = null, serial = null;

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

class SerialLink {
  constructor(port) { this.port = port; this.waiters = []; this.chain = Promise.resolve(); }
  async open() {
    await this.port.open({baudRate: 115200});
    this.writer = this.port.writable.getWriter();
    this.readLoop();
    await sleep(300);
  }
  async readLoop() {
    const dec = new TextDecoder();
    let buf = "";
    const reader = this.port.readable.getReader();
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        buf += dec.decode(value, {stream: true});
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line[0] === "@" && this.waiters.length) this.waiters.shift()(line);
        }
      }
    } catch (e) { /* unplugged */ }
    conn.mode = "none";
    emit("conn");
  }
  request(method, path, body) {
    // one request at a time: the reply carries no id
    const run = async () => {
      const esc = (body || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n");
      const reply = new Promise((res, rej) => {
        const waiter = line => { clearTimeout(timer); res(line); };
        // if no answer comes, give up on this one only: later answers must not be matched to it
        const timer = setTimeout(() => {
          const i = this.waiters.indexOf(waiter);
          if (i >= 0) this.waiters.splice(i, 1);
          rej(new Error("no answer over USB"));
        }, 8000);
        this.waiters.push(waiter);
      });
      await this.writer.write(new TextEncoder().encode(`@${method} ${path}${esc ? " " + esc : ""}\n`));
      const line = await reply;
      const sp = line.indexOf(" ");
      let json = null;
      try { json = JSON.parse(line.slice(sp + 1)); } catch (e) { /* not json */ }
      return {code: +line.slice(1, sp), json};
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }
}

async function request(method, path, body) {
  let res;
  if (conn.mode === "http") res = await httpRequest(method, path, body);
  else if (conn.mode === "serial") res = await serial.request(method, path, body);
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
    const link = new SerialLink(port);
    await link.open();
    serial = link;
    conn.mode = "serial";
    conn.label = "USB";
    const s = await request("GET", "/api/status");
    emit("conn");
    return s;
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
      const max = conn.mode === "serial" ? 900 : 3000;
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
