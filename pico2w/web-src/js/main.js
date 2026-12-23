// Boot, tabs, the status loop and everything in the header and job bar.
import {initLink, link} from "./link.js";      // first: a link that was followed sets the screen and windows up before anything else reads them
import {$, h, on, emit, toast, prefs, fmtTime, segmented, confirmBox, dialog} from "./util.js";
import {api, conn, pending} from "./api.js";
import {S, loadSettings, jobActive, noteStatus, connKey, timingText} from "./app.js";
import * as diag from "./diag.js";
import {initCloud, setTimingText} from "./cloud.js";
import {initVersion, versionItems, appStale, fwStale} from "./version.js";
import {homeXY} from "./geom.js";
import {found, openPlotter, plottersBox, watchForPlotters, findPlotters} from "./find.js";
import {Paper} from "./paper.js";
import {initControl} from "./control.js";
import {initDraw, clearAll, replan, resetHistory, hasContent} from "./draw.js";
import {initCreate} from "./create.js";
import {initRefImage} from "./refimg.js";
import {initConsole} from "./console.js";
import {initLibrary} from "./library.js";
import {initSettings, showVersions} from "./settings.js";
import {initFollow} from "./follow.js";
import {initLayers} from "./layers.js";
import {initDock} from "./dock.js";
import {initLive, predicting} from "./live.js";
import {initTips} from "./gview.js";
import {initHelp} from "./help.js";
import {initWiring} from "./wiring.js";
import {initStrip} from "./strip.js";

// ---------- theme ----------
function applyTheme(t) {
  const real = t === "auto" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : t;
  document.documentElement.dataset.theme = real;
  document.querySelector("meta[name=theme-color]").content = real === "light" ? "#e9edf4" : "#0b0f17";
  if (S.paper) S.paper.invalidate();
}
const theme = prefs.get("theme", "dark");
applyTheme(theme);

// ---------- tabs ----------
const tabs = [...document.querySelectorAll("[role=tab]")];
// ---- on a phone ----
// There is no bar of screens at the bottom. The page opens on Draw. The question mark at the top opens everything else as one
// long page (Move, Settings, Console, Library, Wiring, Upload, in that order) under a bar of the same names, which jump to
// their part of the page. Draw in that bar goes back to drawing.
const phone = () => matchMedia("(max-width:979px)").matches;
const MORE = ["control", "settings", "console", "library", "wiring", "draw"];
let more = false;
for (const t of tabs) $(t.getAttribute("aria-controls")).dataset.title = t.textContent.trim();
function setMore(on) {
  more = on;
  document.body.classList.toggle("more", on);
  $("helpBtn").setAttribute("aria-expanded", on ? "true" : "false");
}
export function showMore(at) {
  const was = more;
  setMore(true);
  for (const t of tabs) {
    t.setAttribute("aria-selected", "false");
    t.tabIndex = 0;
    $(t.getAttribute("aria-controls")).hidden = t.id === "tab-create";
  }
  document.querySelector(".app").dataset.tab = "more";
  if (!was) { for (const n of MORE) emit("tab", n); emit("tab", "more"); }      // every part fills itself in, as when its screen is opened
  const el = at && at !== "create" ? $("p-" + at) : null;
  requestAnimationFrame(() => { if (el) el.scrollIntoView({block: "start"}); else window.scrollTo({top: 0}); });
}
on("more-toggle", () => { if (more) showTab("create"); else showMore(); });
matchMedia("(max-width:979px)").addEventListener("change", e => { if (!e.matches && more) showTab(prefs.get("tab", "control")); else if (e.matches && !more) showTab("create"); });
// how "nav": one of the screen buttons was pressed
export function showTab(name, focus, how) {
  // Upload is two things on a phone: with nothing on the paper it is the place to open a file, a part of the one page;
  // with a drawing on the paper it is the screen where that drawing is sized, placed and started, and needs the paper in view.
  if (phone() && name !== "create" && (name !== "draw" || (how === "nav" && !hasContent()))) return showMore(name);
  setMore(false);
  for (const t of tabs) {
    const on = t.id === "tab-" + name;
    t.setAttribute("aria-selected", on ? "true" : "false");
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = !on;
    if (on && focus) t.focus();
  }
  prefs.set("tab", name);
  document.querySelector(".app").dataset.tab = name;
  emit("tab", name);
  if (matchMedia("(max-width:979px)").matches) window.scrollTo({top: 0});
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => showTab(t.id.slice(4), false, "nav"));
  t.addEventListener("keydown", e => {
    const d = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
    if (d) { e.preventDefault(); showTab(tabs[(i + d + tabs.length) % tabs.length].id.slice(4), true); }
  });
});
on("goto-tab", name => showTab(name));
// settings may have been changed from the console: show what the plotter has now
on("tab", name => { if (name === "settings" && S.online) loadSettings().catch(() => {}); });

// ---------- header + job bar ----------
const STATE_TEXT = {idle: "Ready", moving: "Moving", drawing: "Drawing", pausing: "Pausing", paused: "Paused", uploading: "Copying", homing: "Homing", alarm: "Alarm"};
let lastJobActive = false, wasWaiting = false, audio = null;

function alertUser(text) {
  toast(text);
  try { if (navigator.vibrate) navigator.vibrate([180, 90, 180]); } catch (e) { /* not supported */ }
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    for (const [f, t] of [[880, 0], [1175, 0.18]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, audio.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.18, audio.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + t + 0.16);
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + t);
      o.stop(audio.currentTime + t + 0.18);
    }
  } catch (e) { /* no sound available */ }
}

// "Is my last command done?" A command can take a moment to reach the plotter (Bluetooth most of all), and then the
// plotter carries it out. The line on the Move card says which of the two is happening, and when the next button is safe.
function renderCmd() {
  const st = S.status, el = $("cmdState");
  let cls = "ok", text = "Done. Ready for the next command.";
  if (!S.online || !st) { cls = "err"; text = "Not connected."; }
  else if (st.state === "alarm") { cls = "err"; text = "Alarm: see the notice above."; }
  else if (pending.n > 0) { cls = "busy"; text = pending.n > 1 ? `Sending ${pending.n} commands to the plotter…` : "Sending to the plotter…"; }
  else if (st.state === "homing") { cls = "busy"; text = "Homing… wait for Done."; }
  else if (st.state === "moving") { cls = "busy"; text = "Moving… wait for Done."; }
  else if (st.state !== "idle") { cls = "busy"; text = (STATE_TEXT[st.state] || st.state) + "."; }
  el.className = "cmdstate " + cls;
  if (el.lastChild && el.lastChild.textContent === text) return;
  el.replaceChildren(h("span", {class: "dot " + cls, "aria-hidden": "true"}), h("span", {text}));
}
on("pending", () => render());
// The phone may change how often it talks to the plotter at any time (to save power, or when another device needs the radio): say so,
// as it changes how quickly buttons are answered. Settings, About shows the link as it is now.
on("linkchange", ({from, to}) => toast(`The phone changed the Bluetooth link: it now talks every ${to} ms (was ${from} ms)${to > from ? ", so buttons answer more slowly" : ""}.`, to > from ? "err" : ""));

// The status pill: a fixed width (nothing beside it shifts) and a dot that is always there. It shows in turn the plotter's name,
// the app's and the firmware's versions (versionItems) and the state; a change of state is shown at once, then the turns go on.
// #stateText holds only the state, for screen readers (the turning text is hidden from them) and for the tests.
let pill = {cls: "", status: "", why: "", i: 0};
function pillItems() {
  const name = conn.mode !== "demo" && S.settings && S.settingsFrom === connKey() ? String(S.settings.name || "").replace(/^PenPlotter\s+/i, "") : "";
  return [...(name ? [{text: name, title: `Plotter ${S.settings.name}${conn.mode === "http" ? ": press to see the others on the network" : ""}`}] : []),
          ...versionItems(), {text: pill.status, title: pill.why || pill.status, status: true}];
}
function showPill() {
  const items = pillItems(), it = items[pill.i % items.length], chip = $("chipState"), t = $("pillText");
  if (t.textContent !== it.text) t.textContent = it.text;
  chip.title = it.title;
  chip.classList.toggle("stale", !!it.stale);
}
function setPill(cls, status, why) {
  const dot = $("stateDot");
  if (dot.className !== "dot " + cls) dot.className = "dot " + cls;
  if ($("stateText").textContent !== status) $("stateText").textContent = status;
  pill.why = why;
  if (status !== pill.status || cls !== pill.cls) { pill.status = status; pill.cls = cls; pill.i = pillItems().length - 1; }      // jump to the state
  showPill();
}
setInterval(() => { pill.i = (pill.i + 1) % pillItems().length; showPill(); }, 2500);
on("version", showPill);
// a press: when a newer app or firmware is out, Versions and updates (what each is, how old, what the newest works on, Update,
// and the update and log switches); otherwise the plotters on the network, or About
$("chipState").onclick = () => {
  if (appStale() || fwStale()) return showVersions();
  if (conn.mode === "http") plottersBox(); else $("aboutBtn").click();
};

function render() {
  renderCmd();
  const st = S.status;
  if (!S.online || !st) {
    setPill("err", conn.mode === "none" ? "Connecting" : "Not connected", "No plotter answering");
  } else {
    const sending = pending.n > 0 && st.state !== "alarm", word = sending ? "Sending" : STATE_TEXT[st.state] || st.state;
    // Ready (green) only with a plotter whose own settings have been read. The demo is red, as nothing moves; connected to a
    // plotter but still holding the demo's settings (not read from it yet) is yellow: it moves, but Home and the limits are not its own.
    if (conn.mode === "demo") setPill("err", st.state === "idle" && !sending ? "Demo" : word, "Demo mode: no plotter connected, nothing moves");
    else if (S.settingsFrom !== connKey()) setPill("warn", st.state === "idle" && !sending ? "Demo" : word, "Connected, still reading the plotter's settings: it moves, but uses the demo's settings until then");
    else setPill(sending ? "busy" : st.state === "idle" ? "ok" : st.state === "alarm" ? "err" : "busy", word, "");
    // shown from home: 0, 0 at home, right and up positive. (G-code and drawings keep the area's own coordinates.)
    const [hx, hy] = S.settings ? homeXY(S.settings) : [0, 0], rel = v => { const t = v.toFixed(1); return t === "-0.0" ? "0.0" : t; };
    $("posX").textContent = rel(st.x - hx);
    $("posY").textContent = rel(st.y - hy);
    $("penText").textContent = st.pen ? "Down" : "Up";
    $("chipPen").classList.toggle("down", !!st.pen);
  }
  // banner: alarm, demo mode, messages
  const banner = $("banner"), btn = $("bannerBtn");
  let text = "", err = false, action = null;
  if (S.online && st && st.alarm) { text = "Stopped: " + st.alarm + ". Check the plotter, then clear the alarm or find home."; err = true; action = ["Clear alarm", () => api.gcode("M999")]; }
  else if (S.online && st && st.unsaved) {
    text = "A command changed a setting. It will be forgotten at power-off unless you save it.";
    action = ["Save to the plotter", async () => {
      try { await api.saveSettings({}); await loadSettings(); toast("Saved: the plotter will remember it", "ok"); } catch (e) { toast(e.message, "err"); }
    }];
  }
  else if (conn.mode === "demo" && found.length) { text = found.length === 1 ? `Found a plotter: ${found[0].name}, at ${found[0].addr}.` : `Found ${found.length} plotters on this network.`; action = found.length === 1 ? ["Open it", () => openPlotter(found[0])] : ["Choose one", plottersBox]; }
  else if (conn.mode === "demo") { text = "Demo mode: no plotter connected. Everything works, but nothing moves." +
    (api.autoBle === "flags" && api.canBluetooth() ? " To connect by itself next time, Chrome needs two flags on: Help, Bluetooth." : ""); if (api.canBluetooth()) action = ["Connect by Bluetooth", connectBluetooth]; else if (api.canUsb()) action = ["Connect by USB", connectUsb]; }
  else if (!S.online && lost && found.length) { text = found.length === 1 ? `Lost the connection. ${found[0].name} answers at ${found[0].addr}.` : `Lost the connection. ${found.length} plotters answer on this network.`; err = true; action = found.length === 1 ? ["Open it", () => openPlotter(found[0])] : ["Choose one", plottersBox]; }
  else if (!S.online && lost) { text = "Lost the connection to the plotter. Trying again…"; err = true; }
  else if (S.online && st && st.message) text = st.message;
  banner.hidden = !text;
  banner.classList.toggle("err", err);
  $("bannerText").textContent = text;
  btn.hidden = !action;
  if (action) { btn.textContent = action[0]; btn.onclick = action[1]; }

  // job bar
  const active = S.uploading || (S.online && st && st.job.active);
  $("jobBar").hidden = !active;
  // phones: the Move screen shows the paper only once home is set or a drawing is running
  document.querySelector(".app").classList.toggle("showpaper", !!(active || (S.status && S.status.homed)));
  if (active && st) {
    const j = st.job, frac = S.uploading ? S.uploadFrac || 0 : (j.total ? j.done / j.total : 0);
    $("jobName").textContent = S.uploading ? "Copying to the plotter" : (j.name || "Drawing");
    $("jobPct").textContent = Math.round(frac * 100) + "%";
    $("jobFill").style.width = (frac * 100).toFixed(1) + "%";
    $("jobProg").setAttribute("aria-valuenow", Math.round(frac * 100));
    const paused = st.state === "paused" || st.state === "pausing";
    $("pauseBtn").hidden = paused || S.uploading;
    $("resumeBtn").hidden = !paused;
    $("resumeBtn").disabled = st.state !== "paused";
    $("jobMsg").hidden = !(paused && j.pauseMessage);
    $("jobMsg").textContent = j.pauseMessage && j.pauseMessage !== "Paused" ? j.pauseMessage + " Then press Continue." : "Paused. Press Continue to carry on.";
    let t = "";
    if (!S.uploading && S.plan && S.plan.seconds && frac > 0.02) t = fmtTime(j.elapsed) + " · about " + fmtTime(Math.max(0, j.elapsed / frac - j.elapsed)) + " left";
    else if (!S.uploading) t = fmtTime(j.elapsed);
    $("jobTime").textContent = t;
    // light up what has been drawn so far
    if (!predicting() && !S.uploading && S.plan && S.plan.lineDist && S.plan.jobLines === j.total) S.paper.set({progress: S.plan.lineDist[Math.min(j.done, S.plan.lineDist.length - 1)]});
  }
  // a pen change needs a person: make it noticeable even from across the room
  const waiting = !!(S.online && st && st.state === "paused" && st.job.pauseMessage);
  if (waiting && !wasWaiting) alertUser(st.job.pauseMessage);
  wasWaiting = waiting;
  document.title = waiting ? "\u23f8 Pen change \u00b7 Pen Plotter" : (active && st && !S.uploading ? Math.round((st.job.total ? st.job.done / st.job.total : 0) * 100) + "% \u00b7 Pen Plotter" : "Pen Plotter");
  if (lastJobActive && !active && st) {
    S.paper.set({progress: null});
    if (st.alarm) toast("Drawing stopped: " + st.alarm, "err");
    else if (st.job.errors) toast(`Finished with ${st.job.errors} rejected commands. ${st.lastError}`, "err");
    else if (st.job.total && st.job.done >= st.job.total) toast("Drawing finished", "ok");
  }
  lastJobActive = !!active;
  emit("status");
}

$("stopBtn").onclick = async () => {
  S.uploading = false;
  try { await api.stop(); toast("Stopped. Pen lifted."); } catch (e) { toast("Could not stop: " + e.message, "err"); }
};
// RULE (owner, 2026-12-23): while the machine is moving, Stop is ALWAYS visible, and it pulses gently. The header's Stop stays
// at the top of every screen; a dialog covers the page and puts it out of reach, so a second Stop rides at the top right of
// whatever dialog is open for as long as the machine moves. Anything new that can cover the header must keep to this.
export const machineMoving = () => !!(S.online && S.status && !["idle", "paused", "alarm"].includes(S.status.state));
const stopFloat = $("stopBtn").cloneNode(true);
stopFloat.id = "stopBtnDlg";
stopFloat.classList.add("stopfloat");
stopFloat.hidden = true;
stopFloat.onclick = () => $("stopBtn").click();
function stopInReach() {
  const mv = machineMoving(), dlg = document.querySelector("dialog[open]");
  document.body.classList.toggle("moving", mv);
  if (mv && dlg) { if (stopFloat.parentNode !== dlg) dlg.append(stopFloat); stopFloat.hidden = false; }
  else stopFloat.hidden = true;
}
on("status", stopInReach);
setInterval(stopInReach, 250);      // a dialog opened between two status reports gets its Stop at once
$("cancelBtn").onclick = async () => {
  if (await confirmBox("Stop this drawing?", "The pen lifts and the rest is not drawn.", "Stop drawing", "danger")) $("stopBtn").click();
};
$("pauseBtn").onclick = () => api.pause().catch(e => toast(e.message, "err"));
$("resumeBtn").onclick = () => api.resume().catch(e => toast(e.message, "err"));
$("fitBtn").onclick = () => S.paper.resize();
// Grid: snap to grid (taps, drawn points, dragged layers) and its size, remembered on this phone or computer
const GRID_SIZES = [1, 2, 5, 10, 20];
function applyGrid() {
  const snap = !!prefs.get("snap", false), grid = GRID_SIZES.includes(prefs.get("grid", 10)) ? prefs.get("grid", 10) : 10;
  S.paper.set({snap, grid});
  const b = $("gridBtn");
  b.setAttribute("aria-pressed", snap ? "true" : "false");
  b.title = `Grid ${grid} mm${snap ? ", snapping" : ""}: snap to grid and grid size`;
}
$("gridBtn").onclick = () => {
  const snapIn = h("input", {type: "checkbox", id: "snapChk"});
  snapIn.checked = !!prefs.get("snap", false);
  snapIn.onchange = () => { prefs.set("snap", snapIn.checked); applyGrid(); };
  const sizes = h("div", {class: "seg", role: "radiogroup", "aria-label": "Grid size", id: "gridSeg"},
    ...GRID_SIZES.map(g => h("button", {type: "button", role: "radio", "aria-checked": g === S.paper.grid ? "true" : "false", "data-grid": String(g), text: g + " mm"})));
  segmented(sizes, "grid", v => { prefs.set("grid", +v); applyGrid(); });
  dialog({title: "Grid", body: [
    h("label", {class: "switch wide"}, snapIn, h("span", {class: "track"}), h("span", {text: "Snap to grid: taps, drawn points and dragged layers land on it"})),
    h("p", {text: "Grid size"}), sizes], buttons: [{label: "Done", value: null, kind: "primary"}]});
};
$("travelBtn").onclick = e => {
  const b = e.currentTarget, on = b.getAttribute("aria-pressed") !== "true";
  b.setAttribute("aria-pressed", on ? "true" : "false");
  S.paper.set({showTravel: on});
};

async function connectUsb() {
  try {
    await api.connectUsb();
    await loadSettings();
    toast("Connected over USB", "ok");
  } catch (e) { if (e.name !== "NotFoundError") toast("USB: " + e.message, "err"); }
}

async function connectBluetooth() {
  try {
    await api.connectBluetooth();
    await loadSettings();
    toast("Connected over Bluetooth", "ok");
  } catch (e) { if (e.name !== "NotFoundError") toast("Bluetooth: " + e.message, "err"); }      // NotFoundError: the list was closed
}

// ---------- status loop ----------
// Every plotter has the same address, and one phone may go from one to another with this page still open. So each status report says which
// plotter it comes from (id) and carries a mark that changes whenever a setting does (cfg). If either is not what the settings we hold came
// with, they are another plotter's, or out of date: fetch them again before anything is built on them. (Older firmware sends neither.)
let staleAt = 0;
function settingsStale(st) {
  const have = S.settings;
  // read over another connection (the demo's, when the first fetch after connecting failed): not this plotter's, whatever
  // the firmware. Until 2026-12-20 firmware without a settings mark kept the demo's settings for good.
  if (S.settingsFrom !== connKey() && conn.mode !== "demo") {
    if (Date.now() - staleAt < 2000) return false;
    staleAt = Date.now();
    return true;
  }
  if (!st || st.cfg === undefined) return false;      // older firmware: no way to tell
  // Settings without a mark are not this plotter's: demo mode's (home bottom left, 100 steps/mm), left in place when the first
  // fetch after connecting failed (Bluetooth timed out). Until 2026-12-19 those counted as up to date and were never replaced,
  // so Home and Max drove to the demo's corners.
  if (have && have.cfg !== undefined && st.cfg === have.cfg && st.id === have.id) return false;
  if (Date.now() - staleAt < 2000) return false;      // one fetch at a time, and a slow link is not flooded
  staleAt = Date.now();
  return true;
}
// Coming back to the page (the phone was on another Wi-Fi, or the screen was off): look at once, not at the next tick.
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || !S.online) return;
  try { const st = await api.status(); S.status = st; if (settingsStale(st)) await loadSettings(); } catch (e) { /* the loop will notice */ }
});
let fails = 0, lost = false;
let lastState = "", lastConn = "", slowAt = 0, slowN = 0;
async function poll() {
  const t0 = performance.now();
  try {
    S.status = await api.status();
    const took = performance.now() - t0;
    // slow answers: at most one line a minute, with how many there were (a slow link made one line every poll)
    if (took > 1500) { slowN++; if (Date.now() - slowAt > 60000) { diag.detail("slow", `status took ${(took / 1000).toFixed(2)} s over ${conn.mode}${slowN > 1 ? ` (${slowN} slow answers since the last line)` : ""}`); slowAt = Date.now(); slowN = 0; } }
    // states: not the moves (each command's own line times them), only the first and drawing, pausing, homing and alarms
    if (S.status.state !== lastState) {
      const quiet = /^(idle|moving)$/.test(S.status.state) && /^(idle|moving)$/.test(lastState);
      if (!quiet) diag.log("state", `${lastState || "-"} -> ${S.status.state}${S.status.now ? " (" + S.status.now + ")" : ""}`);
      lastState = S.status.state;
    }
    noteStatus(S.status);
    if (!S.online) { S.online = true; loadSettings().catch(() => {}); }
    else if (settingsStale(S.status)) loadSettings().catch(() => {});
    fails = 0;
    lost = false;
  } catch (e) {
    // the first failure, and the moment it counts as lost: not every poll while it stays gone
    if (fails === 2 && !lost) diag.log("slow", `status failed 3 times in a row over ${conn.mode}: ${e.message} (lost)`);
    else if (fails === 0) diag.detail("slow", `status failed after ${((performance.now() - t0) / 1000).toFixed(2)} s over ${conn.mode}: ${e.message}`);
    if (++fails >= 3) {
      if (!lost && conn.mode === "http") findPlotters().then(render);      // the moment it is lost, not at the next look round: it may simply be at another address now
      S.online = false; lost = true;
    }
  }
  render();
  // every 0.3 s while the app is in front, moving or not: a move started elsewhere (the cloud, USB, another phone) shows within
  // a third of a second. Until 2026-12-21 an idle plotter was asked every 0.9 s, so such a move showed up to a second late.
  setTimeout(poll, document.hidden ? 2500 : 300);
}

// ---------- boot ----------
S.paper = new Paper($("paper"), $("paperWrap"));
applyGrid();
window.__S = S;            // handles for the automated tests
window.__api = api;
window.__loadSettings = loadSettings;
window.__diag = diag;
window.__emit = emit;
watchForPlotters(() => render());
window.__clear = () => { clearAll(); resetHistory(); };
window.__replan = replan;
window.__paper = S.paper;
initControl();
initDraw();
initCreate();
initRefImage();
initConsole();
initLibrary();
initSettings({applyTheme, connectUsb, connectBluetooth});
initFollow();
initCloud();
setTimingText(timingText);
initVersion();
diag.log("app", `opened: build ${((document.querySelector('script[src*="app.h-"]') || {}).src || "").match(/app\.h-([0-9a-f]+)/)?.[1] || "dev"}, ${diag.isDetailed() ? "detailed" : "short"} log`);
initLayers();
initDock();
initLink();
initLive();
// On a phone the paper is pinned under the header. Tell the browser how tall that is, so anything
// scrolled into view (by the keyboard, a link, or a script) ends up below it, not underneath.
{
  const stage = document.querySelector(".stage");
  const measure = () => {
    const cs = getComputedStyle(stage), pinned = cs.position === "sticky" && cs.display !== "none";
    document.documentElement.style.setProperty("--pinned", (pinned ? Math.round(stage.getBoundingClientRect().height) + 8 : 0) + "px");
  };
  new ResizeObserver(measure).observe(stage);
  on("tab", () => requestAnimationFrame(measure));
  on("doc-changed", () => requestAnimationFrame(measure));
  measure();
}
initTips();
initHelp();
initWiring();
initStrip();
const themeSeg = segmented($("themeSeg"), "theme", v => { prefs.set("theme", v); applyTheme(v); });
themeSeg.set(theme);
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => applyTheme(prefs.get("theme", "dark")));
showTab(phone() && !link.used ? "create" : prefs.get("tab", "control"));
on("conn", render);
on("conn", () => { const k = conn.mode + " " + (conn.label || ""); if (k !== lastConn) { diag.log("link", "now " + (conn.mode === "demo" ? "demo mode (no plotter)" : "connected by " + (conn.label || conn.mode))); lastConn = k; } });
api.connect().then(() => {
  poll();
  if (conn.mode === "demo") api.autoBluetooth().then(ok => { if (ok) onAuto(); });
});
on("autoconnected", () => onAuto());
async function onAuto() {
  toast("Connected over Bluetooth", "ok");
  await loadSettings().catch(() => {});      // logged; the status loop fetches them again (settingsStale)
}
if ("serviceWorker" in navigator && location.protocol === "https:") {
  // a new version of the app takes over the offline cache: show it straight away instead of after a second reload
  const had = !!navigator.serviceWorker.controller;
  let turned = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !turned && !jobActive()) { turned = true; location.reload(); } });
  navigator.serviceWorker.register("sw.js").then(r => r.update()).catch(() => {});
}
