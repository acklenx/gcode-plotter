// The cloud log (pico2w/cloud, a Cloudflare Worker in front of a D1 database): while connected and online, this app sends its
// own log and the plotter's every 15 s, so problems can be looked at without anyone copying anything. It also runs the tests
// queued there for this plotter (every 3 s): G-code for moves and the pen (from a fixed list of commands), status, the log. Off when the plotter's
// setting cloudLog is 0. In the background only: the plotter's log is asked for at the lowest priority (behind every command)
// and the upload is a plain fetch, so nothing here ever holds up a button press.
import {S} from "./app.js";
import {api, conn} from "./api.js";
import {on, emit} from "./util.js";
import * as diag from "./diag.js";

export const CLOUD = "https://penplotter-logs.cloudflare-com-cc6.workers.dev/";
const EVERY = 15000;
let busy = false, lastWhy = "";
// why the cloud was not used, logged once each time the reason changes (so a silent failure shows in the app log)
function why(text) { info.send = text; if (text !== lastWhy) { lastWhy = text; diag.detail("cloud", text); } }
// for the logs' header: what the cloud is doing now, whatever the log's detail (2026-12-21: tasks went untaken and nothing said why)
const info = {send: "not tried yet", sentAt: 0, tasks: "not tried yet", tasksAt: 0};
const ago = t => t ? Math.round((Date.now() - t) / 1000) + " s ago" : "never";
export const cloudText = () => `sending logs: ${info.send} (last sent ${ago(info.sentAt)}); tests: ${info.tasks} (last asked ${ago(info.tasksAt)})`;
function taskWhy(text) { info.tasks = text; return false; }
// a page served from this computer is the simulator and the tests: never the cloud unless a test asks (window.__cloudTest).
// Until 2026-12-20 only the id "sim" was skipped, and a test that renames its simulator took a real queued task.
const local = () => /^(localhost|127\.|0\.0\.0\.0$|\[::1\]$)/.test(location.hostname) && !window.__cloudTest;
const seen = key => { try { return JSON.parse(localStorage.getItem("pp.cloud") || "{}")[key]; } catch (e) { return undefined; } };
const mark = (key, v) => { try { const m = JSON.parse(localStorage.getItem("pp.cloud") || "{}"); m[key] = v; localStorage.setItem("pp.cloud", JSON.stringify(m)); } catch (e) { /* off */ } };

async function post(report) {
  const r = await fetch(CLOUD + "report", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(report)});
  if (!r.ok) throw new Error("cloud " + r.status);
}

export async function cloudTick() {
  if (busy || local()) return;
  if (!conn.mode || conn.mode === "demo") return why("not sending: no plotter connected");
  if (!navigator.onLine) return why("not sending: this phone is offline");
  const st = S.status || {}, set = S.settings || {};
  if (+set.cloudLog === 0) return why("not sending: the plotter's Send logs setting is off");
  const id = st.id || set.id;
  if (id === "sim" && !window.__cloudTest) return;      // the simulator (tests): not unless asked
  if (!id || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return why("not sending: no plotter id in its status (" + JSON.stringify(id) + ")");
  busy = true;
  try {
    const fw = set.version || "";
    // this app's lines since the last upload
    const appKey = "app:" + id, a = diag.after(seen(appKey) || "");
    if (a.lines.length) { await post({plotter: id, source: "app", kind: "log", fw, lines: [`(${conn.mode} ${conn.label || ""}, ${navigator.userAgent})`, ...a.lines.slice(-900)]}); mark(appKey, a.next); }
    // the plotter's: only what is new (it numbers its lines; a restart starts again from 1)
    const plotKey = "plotter:" + id;
    let since = seen(plotKey) || 0, d;
    try { d = await api.web("GET", "/api/devlog?since=" + since); } catch (e) { d = null; }      // older firmware: no log
    if (d && d.seq < since) { since = 0; d = await api.web("GET", "/api/devlog?since=0"); }      // it restarted
    if (d && d.lines.length) {
      const now = Date.now();
      const lines = d.lines.map(([n, ms, t]) => `${new Date(now - (d.now - ms)).toISOString()} +${(ms / 1000).toFixed(3)}s ${t}`);
      await post({plotter: id, source: "plotter", kind: "log", fw, lines});
      mark(plotKey, d.seq);
    }
    info.sentAt = Date.now();
    why("sending to the cloud: working");
  } catch (e) { why("sending to the cloud failed: " + e.message); }
  finally { busy = false; }
}

// ---- tests queued in the cloud for this plotter, run through this app (the plotter is reached the way the buttons reach it) ----
const ALLOWED = /^(G0|G1|G2|G3|G4|G28|G90|G91|G92|M3|M5|M280|M114|M400)\b/i;      // moves, the pen, home, where it is
let taskBusy = false;
async function result(id, task, lines) {
  await post({plotter: id, source: "app", kind: "result", fw: (S.settings || {}).version || "", task, lines});
}
async function runTask(id, t) {
  const t0 = performance.now(), ms = () => Math.round(performance.now() - t0) + " ms";
  diag.log("task", `#${t.id} ${t.test} ${t.args || ""}`);
  if (t.test === "gcode" || t.test === "move" || t.test === "pen") {
    let lines = t.test === "move" ? ["G91", `G0 X${+t.args.split(/\s+/)[0] || 0} Y${+t.args.split(/\s+/)[1] || 0}`, "G90"]
              : t.test === "pen" ? [/down/i.test(t.args) ? "M3" : "M5"]
              : String(t.args || "").split(/[;\n]/).map(l => l.trim()).filter(Boolean);
    const bad = lines.find(l => !ALLOWED.test(l));
    if (!lines.length || lines.length > 20 || bad) return result(id, t.id, [`refused: ${bad ? "not an allowed command: " + bad : "1 to 20 lines"}`]);
    const before = S.status ? `${S.status.x},${S.status.y} ${S.status.state}` : "?";
    let r;
    emit("expectmove", lines);      // shown on the screen as it sets off, like a button's move
    try { r = await api.gcode(lines); } catch (e) { return result(id, t.id, [`failed after ${ms()}: ${e.message}`]); }
    const answered = ms();
    // until the plotter says it is idle again (or 60 s)
    let st = null;
    for (let i = 0; i < 200; i++) {
      await new Promise(f => setTimeout(f, 300));
      try { st = await api.status(); } catch (e) { continue; }
      if (st.state === "idle" && performance.now() - t0 > 300) break;
    }
    return result(id, t.id, [`sent ${lines.join(" | ")}`, `answered in ${answered} (${JSON.stringify(r)})`, `idle again after ${ms()}`,
                             `from ${before} to ${st ? st.x + "," + st.y + " " + st.state : "?"}`, timingTextSafe()]);
  }
  if (t.test === "status") {
    try { const st = await api.status(); return result(id, t.id, ["status " + JSON.stringify(st), "settings " + JSON.stringify(S.settings || {}), "link " + (api.linkInfo() || conn.mode)]); }
    catch (e) { return result(id, t.id, ["status failed: " + e.message]); }
  }
  if (t.test === "log") { await cloudTick(); return result(id, t.id, ["logs sent"]); }
  return result(id, t.id, ["unknown test: " + t.test]);
}
let timingTextSafe = () => "";
export function setTimingText(fn) { timingTextSafe = () => { try { return fn(); } catch (e) { return ""; } }; }
async function taskTick() {
  if (taskBusy || local()) return;
  if (!conn.mode || conn.mode === "demo") return taskWhy("no plotter connected");
  if (!navigator.onLine) return taskWhy("this phone is offline");
  const st = S.status || {}, set = S.settings || {};
  if (+set.cloudLog === 0) return taskWhy("the plotter's Send logs setting is off");
  if (!st.id || !/^[A-Za-z0-9_-]{1,40}$/.test(st.id)) return taskWhy("no plotter id in its status (" + JSON.stringify(st.id) + ")");
  if (st.id === "sim" && !window.__cloudTest) return;
  if (st.job && st.job.active) return taskWhy("waiting: a drawing is running");      // never in the middle of a drawing
  taskBusy = true;
  try {
    const r = await fetch(CLOUD + "tasks?plotter=" + encodeURIComponent(st.id), {cache: "no-store"});
    info.tasksAt = Date.now();
    if (!r.ok) return taskWhy("the cloud answered " + r.status);
    const {tasks} = await r.json();
    taskWhy(`working, as plotter ${st.id}${tasks && tasks.length ? `, running ${tasks.length}` : ""}`);
    for (const t of tasks || []) await runTask(st.id, t);
  } catch (e) { taskWhy("asking failed: " + e.message); why("asking the cloud for tests failed: " + e.message); }
  finally { taskBusy = false; }
}

export function initCloud() {
  setInterval(() => cloudTick(), EVERY);
  setInterval(() => taskTick(), 3000);
  on("conn", () => setTimeout(() => cloudTick(), 4000));
}
