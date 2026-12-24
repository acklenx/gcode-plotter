// A pretend plotter that runs in the browser, used when the page is opened
// without a real one (for example from a hosted copy). Same API as the firmware.
const QLEN = 32;
import {homeXY} from "./geom.js";
const DEF = {stepsPerMmX: 54.1, stepsPerMmY: 54.1, areaW: 80, areaH: 80, invertX: 0, invertY: 1, reverseY2: 0, wiring: 1, backlashX: 0, backlashY: 0, btWifi: 0, autoUpdate: 0, logDetail: 1, cloudLog: 1,maxSpeed: 8, drawSpeed: 8,
  startSpeed: 2.5, accel: 15, penUp: 60, penDown: 80, penLoad: 6, penSettleMs: 150, penRate: 70, endstops: 0, endstopNC: 0, homeDirX: -1,
  homeDirY: -1, homeSpeed: 4, homeBackoff: 3, softLimits: 0, hardLimits: 1, idleReleaseS: 5, ipLast: 200, name: "Demo plotter", ssid: ""};

export class DemoPlotter {
  constructor() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("plotter.demoSettings") || "{}"); } catch (e) { /* ignore */ }
    this.cfg = Object.assign({}, DEF, saved);
    [this.x, this.y] = homeXY(this.cfg); this.pen = false; this.penAngle = this.cfg.penUp; this.rel = false; this.homed = false;
    this.queue = []; this.busy = false; this.override = 100; this.feed = 0; this.message = "";
    this.log = []; this.seq = 0;
    this.job = {state: "none", lines: [], fed: 0, done: 0, errors: 0, name: "", pauseMessage: "", start: 0, end: 0};
    this.lastError = ""; this.t0 = Date.now(); this.speedup = 6; this.resume = null;
    this.loop();
  }
  sleep(ms) { return new Promise(r => setTimeout(r, ms / this.speedup)); }
  addLog(src, line, reply) { this.log.push({n: ++this.seq, src, line, reply}); if (this.log.length > 40) this.log.shift(); }
  word(l, c) { const m = new RegExp(c + "\\s*(-?[\\d.]+)").exec(l.replace(/^\S+/, "")); return m ? +m[1] : null; }

  async moveTo(tx, ty, speed) {
    const dist = Math.hypot(tx - this.x, ty - this.y);
    const steps = Math.max(1, Math.ceil(dist / 0.5));
    const sx = this.x, sy = this.y;
    for (let i = 1; i <= steps; i++) {
      if (this.abort) return false;
      this.x = sx + (tx - sx) * i / steps;
      this.y = sy + (ty - sy) * i / steps;
      await this.sleep(dist / steps / (speed * this.override / 100) * 1000);
    }
    return true;
  }
  async exec(raw) {
    const l = raw.split(";")[0].trim().toUpperCase();
    if (!l) return "OK";
    const m = /^([GM])(\d+)/.exec(l);
    if (/^M117/.test(l)) { this.message = raw.trim().slice(4).trim(); return "OK"; }
    if (!m) return "ERR UNKNOWN CMD";
    const code = +m[2], c = this.cfg;
    if (m[1] === "G") {
      if (code <= 3) {
        const X = this.word(l, "X"), Y = this.word(l, "Y"), F = this.word(l, "F");
        const tx = this.rel ? this.x + (X || 0) : (X === null ? this.x : X), ty = this.rel ? this.y + (Y || 0) : (Y === null ? this.y : Y);
        if (F) this.feed = F;
        if (c.softLimits && (tx < -0.01 || ty < -0.01 || tx > c.areaW + 0.01 || ty > c.areaH + 0.01)) return "ERR SOFT LIMIT";
        const ok = await this.moveTo(tx, ty, code === 0 ? c.maxSpeed : Math.min(c.maxSpeed, this.feed ? this.feed / 60 : c.drawSpeed));
        return ok ? "OK" : "ERR STOPPED";
      }
      if (code === 4) { await this.sleep(this.word(l, "S") !== null ? this.word(l, "S") * 1000 : (this.word(l, "P") || 0)); return "OK"; }
      if (code === 20 || code === 21) return "OK";
      if (code === 28) { this.pen = false; [this.x, this.y] = homeXY(this.cfg); this.homed = true; return "OK HOMED (no switches: home set here)"; }
      if (code === 90) { this.rel = false; return "OK"; }
      if (code === 91) { this.rel = true; return "OK"; }
      if (code === 92) {
        const X = this.word(l, "X"), Y = this.word(l, "Y");
        if (X === null && Y === null) { this.x = 0; this.y = 0; } else { if (X !== null) this.x = X; if (Y !== null) this.y = Y; }
        this.homed = true;
        return "OK ORIGIN SET";
      }
      return "ERR UNKNOWN G" + code;
    }
    const S = this.word(l, "S");
    switch (code) {
      case 0: case 1: case 400: return "OK";
      case 3: case 4: await this.sleep(300); this.pen = true; this.penAngle = S === null ? c.penDown : S; return "OK PEN DOWN";
      case 5: await this.sleep(300); this.pen = false; this.penAngle = c.penUp; return "OK PEN UP";
      case 17: return "OK";
      case 18: case 84: return "OK MOTORS OFF";
      case 114: return `X:${this.x.toFixed(2)} Y:${this.y.toFixed(2)} PEN:${this.pen ? "DOWN" : "UP"}`;
      case 115: return "OK FIRMWARE_NAME:PenPlotter-Demo FIRMWARE_VERSION:2.0.0";
      case 119: return "OK ENDSTOPS: none fitted";
      case 220: this.override = Math.min(200, Math.max(10, S || 100)); return "OK SPEED " + this.override + "%";
      case 280: this.penAngle = S === null ? this.penAngle : S; await this.sleep(200); return "OK SERVO " + this.penAngle;
      case 281: { const U = this.word(l, "U"), D = this.word(l, "D"), Ld = this.word(l, "L"); if (U !== null) c.penUp = U; if (D !== null) c.penDown = D; if (Ld !== null) c.penLoad = Math.min(90, Math.max(1, Math.round(Ld))); return "OK"; }
      case 282: { const n = Math.min(c.penLoad || 6, Math.abs(c.penUp - c.penDown)); await this.sleep(300); this.pen = false; this.penAngle = c.penDown + (c.penUp < c.penDown ? -n : n); return "OK PEN LOAD " + this.penAngle; }
      case 500: this.save(); return "OK SAVED";
      case 503: return "OK STEPS/MM X:" + c.stepsPerMmX + " Y:" + c.stepsPerMmY;
      case 999: return "OK ALARM CLEARED";
    }
    return "ERR UNKNOWN M" + code;
  }
  save() { try { localStorage.setItem("plotter.demoSettings", JSON.stringify(this.cfg)); } catch (e) { /* ignore */ } }

  async loop() {
    for (;;) {
      const j = this.job;
      if (j.state === "running") {
        while (this.queue.length < 6) {
          if (j.fed >= j.lines.length) { if (!this.queue.length && !this.busy) { j.state = "none"; j.end = Date.now(); } break; }
          const line = j.lines[j.fed++];
          if (/^M(0|1|600)\b/i.test(line)) { j.pauseMessage = line.replace(/^\S+\s*/, "") || "Paused by the drawing"; j.done++; j.state = "pausing"; break; }
          this.queue.push({line, src: "job"});
        }
      } else if (j.state === "pausing" && !this.queue.length) {
        this.resume = {pen: this.pen, angle: this.penAngle, x: this.x, y: this.y};
        this.pen = false;
        j.state = "paused";
      }
      const c = this.queue.shift();
      if (!c) {
        if (this.abort) { this.abort = false; this.pen = false; this.rel = false; }
        await new Promise(r => setTimeout(r, 20));
        continue;
      }
      this.busy = true;
      this.now = c;
      const reply = this.abort ? "ERR STOPPED" : await this.exec(c.line);
      const err = reply.startsWith("ERR");
      if (c.src !== "job" || err) this.addLog(c.src, c.line, reply);
      if (c.src === "job") { j.done++; if (err && !this.abort) { j.errors++; this.lastError = c.line + " -> " + reply; } }
      this.now = null;
      this.busy = false;
    }
  }

  status() {
    const j = this.job;
    let state = "idle";
    if (j.state === "paused") state = "paused"; else if (j.state === "pausing") state = "pausing";
    else if (j.state === "uploading") state = "uploading"; else if (j.state === "running") state = "drawing";
    else if (this.busy || this.queue.length || this.abort) state = "moving";
    const ph = v => ((Math.round(v * 100) % 8) + 8) % 8;
    return {state, ph: [ph(this.x), ph(this.y)], motors: state === "idle" ? 0 : 1, led: 1, rel: this.rel ? 1 : 0, x: +this.x.toFixed(2), y: +this.y.toFixed(2), pen: this.pen ? 1 : 0, penAngle: this.penAngle, homed: this.homed,
      queued: this.queue.length, free: QLEN - this.queue.length, override: this.override, endstops: false, endstopX: false, endstopY: false,
      alarm: "", message: this.message,
      job: {active: j.state !== "none" && j.state !== "uploading", name: j.name, total: j.lines.length, done: j.done, errors: j.errors,
        pauseMessage: j.pauseMessage, elapsed: Math.round(((j.state === "none" ? j.end : Date.now()) - j.start) / 1000 * this.speedup)},
      now: this.now ? this.now.line : "", nowJob: !!(this.now && this.now.src === "job"),
      lastError: this.lastError, logSeq: this.seq, uptime: Math.round((Date.now() - this.t0) / 1000)};
  }
  settings() { return Object.assign({}, this.cfg, {version: "2.0.0-demo", net: {ap: true, ssid: "demo", ip: "not connected", demo: true}}); }

  // Same request/response shape as the firmware's HTTP API.
  request(method, path, body = "") {
    const fail = (code, error) => ({code, json: {error}});
    const ok = json => ({code: 200, json});
    const j = this.job, lines = body.split("\n").map(s => s.trim()).filter(Boolean);
    const [p, q] = path.split("?");
    if (method === "GET") {
      if (p === "/api/status") return ok(this.status());
      if (p === "/api/settings") return ok(this.settings());
      if (p === "/api/log") { const since = +(new URLSearchParams(q).get("since") || 0); return ok({seq: this.seq, entries: this.log.filter(e => e.n > since)}); }
      return fail(404, "not found");
    }
    const jobBusy = ["running", "pausing", "uploading"].includes(j.state);
    switch (p) {
      case "/api/stop": j.state = "none"; j.end = Date.now(); this.queue.length = 0; this.abort = true; j.pauseMessage = ""; return ok({ok: true});
      case "/api/pause": if (j.state !== "running") return fail(409, "no drawing is running"); j.pauseMessage = "Paused"; j.state = "pausing"; return ok({ok: true});
      case "/api/resume":
        if (j.state !== "paused") return fail(409, "not paused");
        this.queue.push({line: "G90", src: "sys"}, {line: `G0 X${this.resume.x.toFixed(2)} Y${this.resume.y.toFixed(2)}`, src: "sys"});
        if (this.resume.pen) this.queue.push({line: "M3 S" + this.resume.angle, src: "sys"});
        j.pauseMessage = ""; j.state = "running";
        return ok({ok: true});
      case "/api/gcode": {
        let n = 0;
        for (const line of lines) {
          if (/^M220/i.test(line)) { this.override = Math.min(200, Math.max(10, +(/S\s*([\d.]+)/i.exec(line) || [0, 100])[1])); n++; continue; }
          if (/^M112/i.test(line)) return this.request("POST", "/api/stop");
          if (jobBusy) return fail(409, "a drawing is running");
          if (this.queue.length >= QLEN) break;
          this.queue.push({line, src: "web"});
          n++;
        }
        return ok({accepted: n, free: QLEN - this.queue.length, logSeq: this.seq});
      }
      case "/api/job/begin":
        if (j.state !== "none" && j.state !== "uploading") return fail(409, "busy");
        Object.assign(j, {state: "uploading", lines: [], fed: 0, done: 0, errors: 0, name: body.trim(), pauseMessage: ""});
        this.lastError = "";
        return ok({ok: true});
      case "/api/job/append": if (j.state !== "uploading") return fail(409, "no upload in progress"); j.lines.push(...lines); return ok({lines: j.lines.length});
      case "/api/job/start": if (j.state !== "uploading" || !j.lines.length) return fail(409, "nothing uploaded"); j.state = "running"; j.start = Date.now(); return ok({ok: true});
      case "/api/job/cancel": if (j.state === "uploading") j.state = "none"; return ok({ok: true});
      case "/api/settings": {
        if (jobBusy || this.busy) return fail(409, "busy");
        for (const line of lines) {
          const i = line.indexOf("=");
          const k = line.slice(0, i), v = line.slice(i + 1);
          if (k in DEF) this.cfg[k] = typeof DEF[k] === "number" ? +v : v;
        }
        this.save();
        return ok(Object.assign(this.settings(), {saved: true, restartNeeded: false, rejected: ""}));
      }
      case "/api/settings/reset": this.cfg = Object.assign({}, DEF); this.save(); return ok(Object.assign(this.settings(), {saved: true}));
      case "/api/restart": return ok({ok: true});
    }
    return fail(404, "not found");
  }
}
