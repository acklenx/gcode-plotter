// Help and About, opened from the top bar on every screen.
import {$, h, dialog, emit, toast} from "./util.js";
import {S, timingText} from "./app.js";
import {conn, api} from "./api.js";
import * as diag from "./diag.js";
import {cloudText} from "./cloud.js";

// The public home of the source code. While this is empty the GitHub links stay hidden.
export const REPO_URL = "https://github.com/acklenx/gcode-plotter";
// The full guide, with pictures.
export const GUIDE_URL = "https://acklenx.github.io/gcode-plotter/";
// Building the plotter: parts list, screws, steps, wiring.
export const ASSEMBLY_URL = "https://github.com/acklenx/gcode-plotter/blob/main/docs/assembly.md";
const DESIGN_URL = "https://yamanekovillage.com/articles/penplotter/";

const ext = (href, text) => h("a", {href, target: "_blank", rel: "noopener noreferrer", text});
const list = rows => h("ul", {class: "helplist"}, ...rows.map(([b, t]) => h("li", {}, h("b", {text: b + " "}), t)));
const keys = rows => h("dl", {class: "helpkeys"}, ...rows.flatMap(([k, t]) => [h("dt", {}, ...k.split(" / ").map(x => h("kbd", {text: x}))), h("dd", {text: t})]));

function helpBody() {
  return [
    h("p", {}, "This is the short version. ", ext(GUIDE_URL, "The full guide, with pictures"), " covers wiring, every screen and troubleshooting. ", ext(ASSEMBLY_URL, "The assembly guide"), " shows how to build the plotter: parts list, screws and every step."),
    h("h3", {text: "The screens"}),
    list([
      ["Move", "jog the pen, lift and lower it, and tell the plotter where home is. Do this first."],
      ["Draw", "sketch on the paper, type words, or make a pattern. Everything you add becomes a layer."],
      ["Upload", "open an SVG, G-code or shared drawing file, then set its size and pen colours."],
      ["Console", "send single G-code commands and read what the plotter answers."],
      ["Library", "ready-made drawings, and the ones you have saved."],
      ["Settings", "paper size, home corner, speeds and Calibrate speed, pen heights, calibration and Measure backlash, and Wi-Fi."],
    ]),
    h("h3", {text: "Drawing it"}),
    h("p", {text: "The Draw button above the paper starts the plotter. With no plotter connected it says Preview and plays the drawing on screen, line by line. Stop, top right, halts everything at once."}),
    h("h3", {text: "Layers"}),
    h("p", {text: "Click a thumbnail or the drawing itself to select a layer; drag it to move it, drag a corner to resize. Ctrl-click or Shift-click selects several. The Arrange button lines layers up and spaces them out: rest the mouse on a button to try it, click to keep it."}),
    h("h3", {text: "Keys"}),
    keys([
      ["Ctrl+Z", "undo"], ["Ctrl+Shift+Z / Ctrl+Y", "redo"], ["Ctrl+C / Ctrl+X / Ctrl+V", "copy, cut, paste layers"],
      ["Ctrl+D", "duplicate"], ["Ctrl+G / Ctrl+Shift+G", "group, ungroup"], ["Arrows", "nudge 1 mm (Shift: 5 mm); on Move, jog the pen"],
      ["Delete", "remove the selected layers"], ["Esc", "select nothing"],
    ]),
    h("h3", {text: "Bluetooth"}),
    h("p", {text: "Press Connect by Bluetooth once and pick your plotter. To have the app connect by itself every time it opens, Chrome on Android needs two settings that are off by default: open chrome://flags in a new tab, turn on Experimental Web Platform features and Use the new permissions backend for Web Bluetooth, then press Relaunch. Connect once more with the button; after that it connects as soon as the plotter is on and in range."}),
    h("h3", {text: "The light on the plotter"}),
    list([
      ["Steady:", "a phone or computer is connected."],
      ["Morse CQ:", "its own PenPlotter Wi-Fi is up, waiting for you (192.168.4.1)."],
      ["Slow flash:", "on your Wi-Fi, waiting."],
      ["Fast flash:", "talking, or joining your Wi-Fi."],
      ["SOS:", "a problem, or it could not join your Wi-Fi."],
    ]),
  ];
}

function aboutBody() {
  const st = S.status || {};
  const src = [h("a", {href: "https://github.com/acklenx/gcode-plotter/archive/refs/heads/main.zip", target: "_blank", rel: "noopener", text: "Download the source code"}), " (from GitHub)"];
  if (REPO_URL) src.push(" · ", ext(REPO_URL, "GitHub"), " · ", ext(GUIDE_URL, "Guide"));
  return [
    h("p", {text: "Firmware and web app for a small pen plotter built from two or three 28BYJ-48 stepper motors, a hobby servo and a Raspberry Pi Pico 2 W. The app is served by the plotter itself and also works offline as a demo."}),
    timingText() ? h("p", {text: timingText()}) : null,
    h("p", {text: conn.mode === "demo" ? "Demo mode: no plotter connected." : `Firmware ${(S.settings || {}).version || st.version || "?"} · connected by ${conn.label || "-"}`}),
    ...(api.linkInfo() ? [h("p", {text: "Bluetooth: " + api.linkInfo()})] : []),
    h("p", {}, ...src),
    h("p", {}, "Designed by Quincy Acklen at Maker Lab Kids. Inspired by ", ext(DESIGN_URL, "the Yamaneko Village pen plotter"), "."),
    h("p", {}, "Lettering styles are Hershey fonts and open-licensed typefaces: ", h("a", {href: "letters/LICENSES.txt", target: "_blank", rel: "noopener", text: "licences"}), "."),
  ];
}

// ---- the two logs, to copy and paste: this app's (on this phone) and the plotter's own (GET /api/devlog) ----
const pad = (n, w = 2) => String(n).padStart(w, "0");
const clock = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
diag.setHeader(() => {
  const st = S.settings || {}, app = (document.querySelector('script[src*="app.h-"]') || {}).src || "?";
  return [
    `App: ${app.split("/").pop()} from ${location.origin}`,
    `Phone: ${navigator.userAgent}`,
    `Connection: ${conn.mode === "demo" ? "demo mode" : (conn.label || conn.mode)}`,
    ...(api.linkInfo() ? ["Bluetooth: " + api.linkInfo()] : []),
    `Settings (${S.settingsFrom === undefined ? "not read" : S.settingsFrom.startsWith("demo") ? "the demo's, NOT the plotter's" : "read from the plotter"}): speed override ${(S.status || {}).override ?? "?"}%, steps/mm ${st.stepsPerMmX}/${st.stepsPerMmY}, top speed ${st.maxSpeed} mm/s, drawing ${st.drawSpeed} mm/s, start ${st.startSpeed} mm/s, accel ${st.accel} mm/s², ` +
      `area ${st.areaW}x${st.areaH} mm, hardware revision ${st.hwRev ?? "?"}, Wi-Fi with Bluetooth ${st.btWifi}, update by itself ${st.autoUpdate ?? "?"}, firmware ${st.version || "?"}`,
    `Cloud: ${cloudText()}`,
  ];
});
// copied logs keep their newest lines only: a long paste is cut off at its end, where the newest lines are (2026-12-21: a 41 KB
// copy lost everything after the first 25 KB). The Logs screen still shows all of both.
const COPY_LINES = 60;
const newest = (text, n) => { const ls = text.split("\n"), head = ls.indexOf(""); if (head < 0 || ls.length - head - 1 <= n) return text;
  return [...ls.slice(0, head + 1), `(the newest ${n} lines of ${ls.length - head - 1}; Logs shows them all)`, ...ls.slice(-n)].join("\n"); };
async function plotterLog() {
  if (conn.mode === "demo" || !conn.mode) return "Plotter log: no plotter connected (demo mode).";
  let fw = {}, d;
  try { fw = await api.web("GET", "/api/fw"); } catch (e) { /* older firmware */ }
  try { d = await api.web("GET", "/api/devlog"); } catch (e) { return `Plotter log: could not get it (${e.message})${e.code === 404 ? ": this firmware has no log yet; flash the new one" : ""}.`; }
  const now = Date.now();
  const rows = d.lines.map(([n, ms, t]) => `${clock(new Date(now - (d.now - ms)))}  +${(ms / 1000).toFixed(3).padStart(10)} s  ${t}`);
  return [`Plotter log, read ${clock(new Date(now))} (times on this phone's clock; + is time since the plotter started)`,
          `Firmware ${fw.id || "?"} ${fw.version || ""}, board ${fw.board || "?"}, hardware revision ${fw.hw ?? "?"}, up ${secsText(d.now)}, ${d.seq} lines written since it started (the last 200 kept)`,
          "", ...(rows.length ? rows : ["(empty)"])].join("\n");
}
const secsText = ms => ms < 120000 ? Math.round(ms / 1000) + " s" : ms < 7200000 ? Math.round(ms / 60000) + " min" : (ms / 3600000).toFixed(1) + " h";
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* not allowed here (a page on http): the old way */ }
  const ta = h("textarea", {class: "visually-hidden"});
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}
async function copyAndSay(text, what) {
  if (await copyText(text)) toast(`Copied ${what} (${Math.round(text.length / 1024) || 1} KB): paste it into a message`, "ok");
  else toast("This browser would not copy it: open Logs, press and hold in a box, Select all, Copy", "err");
}
// Copy logs: both logs straight to the clipboard, nothing shown.
export async function copyLogs() {
  toast("Reading the logs…");
  await copyAndSay(newest(diag.text(), COPY_LINES) + "\n\n" + newest(await plotterLog(), COPY_LINES), "both logs");
}
// Logs: shows them. It opens at once and the plotter's log fills in when it arrives (over Bluetooth it can take seconds): until
// 2026-12-20 it waited for that first, and a second tap landed on Copy both, which appeared under the finger, so the logs were
// copied without ever being shown. Copying is never the default button.
export async function showLogs() {
  const app = diag.text();
  let plotter = "Reading the plotter log…";
  const box = (title, text) => { const ta = h("textarea", {class: "logbox", readonly: true, rows: 9, "aria-label": title}); ta.value = text; return [h("h3", {text: title}), ta]; };
  const [pHead, pBox] = box("Plotter log", plotter);
  const got = plotterLog().then(t => { plotter = t; pBox.value = t; return t; });
  const v = await dialog({title: "Logs", body: [
    h("p", {text: "Copy them and paste them into a message: they say what was sent, when it reached the plotter, how long it waited there and how long it took."}),
    pHead, pBox, ...box("App log (this phone)", app)],
    buttons: [{label: "Copy both", value: "both"}, {label: "Copy plotter log", value: "plotter"}, {label: "Copy app log", value: "app"}, {label: "Close", value: null, kind: "primary"}]});
  if (!v) return;
  if (v !== "app") await got;
  const p = newest(plotter, COPY_LINES), a = newest(app, COPY_LINES);
  await copyAndSay(v === "both" ? a + "\n\n" + p : v === "plotter" ? p : a,v === "both" ? "both logs" : v === "plotter" ? "the plotter log" : "the app log");
}

const logButtons = [{label: "Logs", value: "logs"}, {label: "Copy logs", value: "copy"}];
const logAction = v => { if (v === "logs") showLogs(); else if (v === "copy") copyLogs(); };
export async function showHelp() {
  const v = await dialog({title: "Help", body: helpBody(), buttons: [{label: "About", value: "about"}, ...logButtons, {label: "Close", value: null, kind: "primary"}]});
  if (v === "about") showAbout();
  else logAction(v);
}
export const showAbout = async () => {
  logAction(await dialog({title: "About Pen Plotter", body: aboutBody(), buttons: [...logButtons, {label: "Close", value: null, kind: "primary"}]}));
};

export function initHelp() {
  // on a phone the question mark opens the page with every other screen on it; Help itself is a button there
  $("helpBtn").onclick = () => { if (matchMedia("(max-width:979px)").matches) emit("more-toggle"); else showHelp(); };
  $("moreHelp").onclick = showHelp;
  $("assemblyLink").href = ASSEMBLY_URL;
  $("aboutBtn").onclick = showAbout;
  $("logsBtn").onclick = showLogs;
  $("copyLogsBtn").onclick = copyLogs;
  const g = $("githubLink");
  if (REPO_URL) { g.href = REPO_URL; g.hidden = false; }
}
