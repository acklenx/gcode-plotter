// Settings screen, generated from a schema. Each card saves its own fields.
import {$, h, icon, toast, on, emit, download, confirmBox, dialog} from "./util.js";
import {appVersion} from "./version.js";
import {S, loadSettings, send, moving} from "./app.js";
import {api, conn} from "./api.js";
import {backlashWizard} from "./backlash.js";
import {speedCal, speedCalSummary, speedCalChart} from "./speedcal.js";
import {homeXY} from "./geom.js";
import {checkApp, updateApp, checkFirmware, updateFirmware, kb, firmwareDate} from "./appupdate.js";

const CORNERS = {bl: [-1, -1], tl: [-1, 1], br: [1, -1], tr: [1, 1]};
const cornerOf = st => (st.homeDirY >= 0 ? "t" : "b") + (st.homeDirX >= 0 ? "r" : "l");

const GROUPS = [
  {id: "paper", title: "Drawing area", open: true, note: "How far the pen can travel from home, and which corner home is: the corner the pen is parked in when you switch on. Drawings are scaled to fit inside the area and always come out the right way up.", fields: [
    ["homeCorner", "Home corner", "select", [["bl", "Bottom left"], ["tl", "Top left"], ["br", "Bottom right"], ["tr", "Top right"]]],
    ["areaW", "Width (X)", "mm", {min: 5, max: 2000, step: 1}],
    ["areaH", "Height (Y)", "mm", {min: 5, max: 2000, step: 1}]],
    extra: "usePos"},
  {id: "pen", title: "Pen", note: "Angles are servo degrees. Try them with the pen angle slider on the Move screen.", fields: [
    ["penUp", "Pen up angle", "°", {min: -90, max: 270, step: 1}],
    ["penDown", "Pen down angle", "°", {min: -90, max: 270, step: 1}],
    ["penLoad", "Pen load: degrees short of pen down", "°", {min: 1, max: 90, step: 1}],
    ["penRate", "Pen speed", "°/s", {min: 5, max: 1000, step: 5}],
    ["penSettleMs", "Wait after moving", "ms", {min: 0, max: 2000, step: 10}]],
    extra: "penTest"},
  {id: "speed", title: "Speed", note: "If a motor buzzes and loses its place, lower the start speed and acceleration first, then the top speed.", fields: [
    ["maxSpeed", "Top speed", "mm/s", {min: 0.5, max: 1000, step: 0.5}],
    ["drawSpeed", "Drawing speed", "mm/s", {min: 0.5, max: 1000, step: 0.5}],
    ["startSpeed", "Start speed", "mm/s", {min: 0.1, max: 1000, step: 0.1}],
    ["accel", "Acceleration", "mm/s²", {min: 0.5, max: 20000, step: 0.5}],
    ["idleReleaseS", "Motors off after idle", "s", {min: 0, max: 3600, step: 1}]],
    extra: "speedTest"},
  {id: "calib", title: "Calibration", note: "Draw the 50 mm square from the Draw screen, measure it, and enter what you measured.", fields: [
    ["stepsPerMmX", "Steps per mm, X", "", {min: 1, max: 4000, step: 0.01}],
    ["stepsPerMmY", "Steps per mm, Y", "", {min: 1, max: 4000, step: 0.01}],
    ["invertX", "Reverse X direction", "bool"],
    ["invertY", "Reverse Y direction", "bool"],
    ["reverseY2", "Reverse the left Y motor only", "bool"],
    // which pins the three driver boards are on (the Wiring screen draws the one chosen). Plotters set up before 2026-12-23 are on the earlier one.
    ["wiring", "Wiring (which pins the motors are on)", "select", [["1", "Upright Pico: X GP6-9, left Y GP10-13, right Y GP18-21"], ["0", "Earlier: X GP18-21, right Y GP10-13, left Y GP6-9"]]],
    ["backlashX", "Backlash, X", "mm", {min: 0, max: 3, step: 0.01}],
    ["backlashY", "Backlash, Y", "mm", {min: 0, max: 3, step: 0.01}]],
    extra: "calc"},
  {id: "switches", title: "Limit switches", note: "Wire one switch per axis between the pin and ground: X on GP2, Y on GP3. Fit them at the home corner chosen under Drawing area.", fields: [
    ["endstops", "Limit switches fitted", "bool"],
    ["endstopNC", "Normally-closed switches", "bool"],
    ["homeSpeed", "Homing speed", "mm/s", {min: 0.5, max: 20, step: 0.5}],
    ["homeBackoff", "Back off from switch", "mm", {min: 0, max: 20, step: 0.5}],
    ["hardLimits", "Stop if a switch is hit while drawing", "bool"],
    ["softLimits", "Refuse moves outside the drawing area", "bool"]],
    extra: "switchState"},
  {id: "wifi", title: "Wi-Fi", note: "", fields: [
    ["name", "Plotter name", "text", {maxlength: 23}],
    ["ssid", "Join this network", "text", {maxlength: 32, autocomplete: "off"}],
    ["pass", "Its password", "password", {maxlength: 64, autocomplete: "new-password"}],
    ["ipLast", "Ask for the address ending in", "", {min: 0, max: 254, step: 1}],
    ["apPass", "Password for the plotter's own network (it has none unless you set one; type none to remove it)", "password", {maxlength: 32, autocomplete: "new-password", placeholder: "leave as it is"}],
    // Wi-Fi and Bluetooth share the plotter's radio, and a slow web page can hold the plotter up: by default Wi-Fi rests while a phone is connected by Bluetooth
    ["btWifi", "Wi-Fi while a phone is connected by Bluetooth", "select", [["0", "Off, back when it goes (fastest Bluetooth)"], ["1", "Keep it on"], ["2", "Always off: Bluetooth and USB only"]]],
    // the plotter fetches new releases itself (on the home Wi-Fi, every 5 minutes, never while in use); the app also installs app updates without asking
    ["autoUpdate", "Update by itself (on your home Wi-Fi, looks every 5 minutes, never while in use)", "bool"],
    // which hardware this is (docs/hardware.md): a release installs by itself only on the revisions it lists as working
    ["hwRev", "Hardware revision (1: as built; updates check it)", "", {min: 1, max: 255, step: 1}],
    // both logs (the plotter's and this app's): every command with its timings, or only opened, connections, drawings, alarms and errors
    ["logDetail", "Detailed logs (every command and how long it took; off: only starts, drawings, alarms and errors)", "bool"],
    ["cloudLog", "Send logs to the cloud log (so problems can be looked at without copying anything)", "bool"]],
    extra: "wifi"},
];
// a plotter's name as its network host name: "Brave Otter" is penplotter-brave-otter (the firmware does the same)
const hostOf = n => { const s = String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return !s || s === "pen-plotter" || s === "penplotter" ? "penplotter" : (s.startsWith("penplotter") ? s : "penplotter-" + s).slice(0, 31).replace(/-+$/, ""); };
const inputs = {};

// ---- speed test: runs the numbers typed in the Speed card, saved or not ----
const typedSpeeds = () => ({v: +inputs.maxSpeed.value, v0: +inputs.startSpeed.value, a: +inputs.accel.value});
// how far the test goes on each axis: 90 % of the drawing area, away from home
const testSpan = st => [Math.round(st.areaW * 0.9), Math.round(st.areaH * 0.9)];
// the speed a move of d mm gets up to before it has to brake again
const peakSpeed = (d, {v, v0, a}) => Math.min(v, Math.sqrt(Math.min(v0, v) ** 2 + a * d));
function speedTestLines(st) {
  const {v, v0, a} = typedSpeeds(), [hx, hy] = homeXY(st), [dx, dy] = testSpan(st);
  const fx = hx > 0 ? hx - dx : dx, fy = hy > 0 ? hy - dy : dy;
  const lines = ["M203 S" + v, "M205 S" + v0, "M204 S" + a, "M5", "G90", "G21", `G92 X${hx} Y${hy}`];
  for (let i = 0; i < 2; i++) lines.push("G0 X" + fx, "G0 X" + hx);          // X there and back, twice
  for (let i = 0; i < 2; i++) lines.push("G0 Y" + fy, "G0 Y" + hy);          // then Y
  for (let i = 0; i < 2; i++) lines.push(`G0 X${fx} Y${fy}`, `G0 X${hx} Y${hy}`);   // then both together
  return lines;
}
function speedNote() {
  const el = $("speedNote"), t = typedSpeeds(), st = S.settings;
  if (!el || !st) return;
  if (!(t.v > 0 && t.v0 > 0 && t.a > 0)) { el.textContent = ""; return; }
  const [dx, dy] = testSpan(st), px = peakSpeed(dx, t), py = peakSpeed(dy, t), n = x => +x.toFixed(x < 10 ? 1 : 0);
  el.textContent = px >= t.v && py >= t.v ? `In the test both directions reach ${n(t.v)} mm/s.`
    : `In the test X gets up to ${n(px)} mm/s over ${dx} mm and Y to ${n(py)} mm/s over ${dy} mm. Raise the acceleration to reach ${n(t.v)}.`;
}

function fieldEl([key, label, kind, opt]) {
  let input;
  if (kind === "bool") {
    input = h("input", {type: "checkbox"});
    inputs[key] = input;
    return h("label", {class: "switch wide"}, input, h("span", {class: "track"}), h("span", {text: label}));
  }
  if (kind === "select") {
    input = h("select", {}, ...opt.map(([v, t]) => h("option", {value: v}, t)));
  } else if (kind === "text" || kind === "password") {
    input = h("input", {type: kind, ...opt});
  } else {
    input = h("input", {type: "number", inputmode: "decimal", ...opt});
  }
  inputs[key] = input;
  return h("label", {class: "num"}, label, kind && !["text", "password", "select"].includes(kind) ? h("span", {class: "unit", text: " " + kind}) : null, input);
}

function fill() {
  const st = S.settings;
  for (const [key, input] of Object.entries(inputs)) {
    if (input === document.activeElement) continue;
    if (key === "homeCorner") input.value = cornerOf(st);
    else if (input.type === "checkbox") input.checked = !!st[key];
    else if (input.type === "password") input.value = "";
    else if (key in st) input.value = typeof st[key] === "number" ? +st[key].toFixed(3) : st[key];
  }
  const net = st.net || {};
  const n = $("wifiNote");
  if (n) n.textContent = conn.mode === "demo" ? "Demo mode: there is no plotter to configure."
    : net.ap ? `The plotter is running its own network "${net.ssid}" at ${net.ip}, ${st.apOpen === false ? "with the password you set" : "with no password: anyone near it can join"}. Enter your Wi-Fi name and password, save, then restart it. Each time it is switched on it runs its own network for 20 seconds first: join it then and it stays that way, so you can always get in. If nobody joins, it moves to your Wi-Fi and asks for the address ending in the number above (200 gives something like 192.168.1.200; 0 lets the router choose), taking it only if nothing else answers there. It moves to your Wi-Fi (so put your phone back on your own Wi-Fi before restarting, or it may rejoin the plotter and hold it here); if that fails it comes back as its own network.`
    : `Connected to "${net.ssid}" at ${net.ip} (also http://${hostOf(S.settings.name)}.local). Clear the network name and save to go back to its own network.`;
  $("aboutNote").textContent = `Firmware ${st.version || "?"} · connected by ${conn.label || "-"}` + (net.ip ? ` · ${net.ip}` : "");
}

async function save(group) {
  const out = {};
  let moved = false;
  for (const [key, , kind] of group.fields) {
    const input = inputs[key];
    if (key === "homeCorner") {
      // The corner only says where the pen parks. Which way the motors turn stays as it is: up the page is still up.
      // (Until 2026-12-17 a change of corner also reversed that axis's motor, which made a correct axis run backwards.)
      const [dx, dy] = CORNERS[input.value] || CORNERS.bl, st = S.settings;
      out.homeDirX = dx; out.homeDirY = dy;
      if ((dx >= 0) !== (st.homeDirX >= 0) || (dy >= 0) !== (st.homeDirY >= 0)) moved = true;
    }
    else if (kind === "bool") out[key] = input.checked ? 1 : 0;
    else if (kind === "password") { if (input.value) out[key] = input.value; }
    else if (input.value !== "" || kind === "text") out[key] = input.value;
  }
  // Wi-Fi always off, chosen from a page that reaches the plotter over Wi-Fi: the page loses it the moment this is saved
  if (out.btWifi === "2" && String(S.settings.btWifi) !== "2" && conn.mode === "http" &&
      !(await confirmBox("Switch Wi-Fi off?", "The plotter's Wi-Fi goes off as soon as this is saved, and this page loses it. After that only Bluetooth (the https copy of the app) or a USB cable reach it, and that is also the only way to turn Wi-Fi back on.", "Switch it off", "danger"))) return;
  try {
    const r = await api.saveSettings(out);
    S.settings = r;
    S.paper.set({area: {w: r.areaW, h: r.areaH}, home: homeXY(r)});
    fill();
    emit("settings");
    if (moved && !r.rejected) {
      // without switches the plotter cannot know where the pen is: take its present place as the new home
      if (!r.endstops) await send("G28");
      toast(r.endstops ? "Home corner changed. Press Find home before drawing." : "Home corner changed. Park the pen in that corner, then press Set home on the Move screen. If an arrow drives the pen the wrong way, use Reverse X or Y direction under Calibration.", "ok");
      return r;
    }
    if (r.rejected) toast("Not accepted (out of range): " + r.rejected, "err");
    else if (r.saved === false) toast("Changed, but the plotter could not store it", "err");
    else toast(r.restartNeeded ? "Saved. Restart the plotter to use the new Wi-Fi settings." : "Saved on the plotter: it will remember this", "ok");
    return r;
  } catch (e) { toast(e.message, "err"); return null; }
}

export function initSettings({connectUsb, connectBluetooth}) {
  const form = $("settingsForm");
  for (const g of GROUPS) {
    const body = h("div", {class: "formgrid"}, ...g.fields.map(fieldEl));
    const extras = [];
    if (g.extra === "usePos") extras.push(h("button", {type: "button", class: "btn small ghost", onclick: () => {
      const st = S.status;
      const [hx, hy] = homeXY(S.settings), w = Math.abs(st ? st.x - hx : 0), hh = Math.abs(st ? st.y - hy : 0);
      if (!st || w < 5 || hh < 5) return toast("Move the pen to the corner opposite home first.", "err");
      inputs.areaW.value = Math.floor(w); inputs.areaH.value = Math.floor(hh);
      toast("Area filled in from the pen position. Press Save.");
    }}, "Use pen position"));
    if (g.extra === "penTest") extras.push(
      h("button", {type: "button", class: "btn small ghost", onclick: () => send("M280 S" + inputs.penUp.value)}, "Try up"),
      h("button", {type: "button", class: "btn small ghost", onclick: () => send("M280 S" + inputs.penDown.value)}, "Try down"),
      h("button", {type: "button", class: "btn small ghost", onclick: () => { const u = +inputs.penUp.value, d = +inputs.penDown.value, n = Math.min(+inputs.penLoad.value || 6, Math.abs(u - d)); send("M280 S" + (d + (u < d ? -n : n))); }}, "Try load"));
    if (g.extra === "speedTest") {
      body.append(h("p", {class: "note wide", id: "speedNote", "aria-live": "polite"}),
        h("p", {class: "note wide", text: "Test speed uses the numbers above without saving them. Park the pen at home first: it takes the present place as home, lifts the pen, then runs X, Y and both together, twice each. If it does not stop where it started, the motors lost steps."}));
      g.testBtn = h("button", {type: "button", class: "btn small ghost", id: "speedTestBtn", onclick: async () => {
        const t = typedSpeeds();
        if (!(t.v > 0 && t.v0 > 0 && t.a > 0)) return toast("Fill in the top speed, start speed and acceleration first.", "err");
        if (await send(speedTestLines(S.settings))) toast("Testing. Stop is at the top right.");
      }}, "Test speed");
      extras.push(g.testBtn);
      const last = h("p", {class: "note wide", id: "speedCalNote", text: speedCalSummary()}), pic = h("div", {class: "sccalbox wide", id: "speedCalChart"});
      pic.innerHTML = speedCalChart();
      body.append(h("p", {class: "note wide", text: "Calibrate speed finds the numbers for you: it runs each axis faster and faster, you press when a motor stalls, and it sets the top speed and acceleration with a margin."}), pic, last);
      const showCal = () => { last.textContent = speedCalSummary(); pic.innerHTML = speedCalChart(); };
      on("settings", showCal);      // another plotter's settings have arrived: show that plotter's calibration, or none
      extras.push(h("button", {type: "button", class: "btn small ghost", id: "speedCalBtn", onclick: async () => { await speedCal(); showCal(); }}, "Calibrate speed"));
    }
    if (g.extra === "calc") {
      const asked = h("input", {type: "number", value: 50, "aria-label": "Length asked for, in mm", inputmode: "decimal"});
      const mx = h("input", {type: "number", placeholder: "X", "aria-label": "Measured X length in mm", inputmode: "decimal", step: 0.1});
      const my = h("input", {type: "number", placeholder: "Y", "aria-label": "Measured Y length in mm", inputmode: "decimal", step: 0.1});
      body.append(h("div", {class: "wide"}, h("span", {class: "lab", text: "Calculator: asked for / measured X / measured Y (mm)"}),
        h("div", {class: "goto"}, asked, mx, my)));
      extras.push(h("button", {type: "button", class: "btn small ghost", onclick: () => {
        const a = +asked.value, x = +mx.value, y = +my.value;
        if (!(a > 0)) return;
        if (x > 0) inputs.stepsPerMmX.value = (S.settings.stepsPerMmX * a / x).toFixed(2);
        if (y > 0) inputs.stepsPerMmY.value = (S.settings.stepsPerMmY * a / y).toFixed(2);
        toast(x > 0 || y > 0 ? "New values filled in. Press Save." : "Enter what you measured first.");
      }}, "Work out steps per mm"));
      body.append(h("p", {class: "note wide", text: "Backlash is the slack taken up when an axis turns round. Measure backlash draws a test, asks which lines meet, and sets the two numbers for you."}));
      extras.push(h("button", {type: "button", class: "btn small ghost", id: "backlashBtn", onclick: () => backlashWizard()}, "Measure backlash"));
    }
    if (g.extra === "switchState") extras.push(h("span", {class: "hint", id: "switchLive"}), h("button", {type: "button", class: "btn small ghost", onclick: () => send("G28")}, "Test: find home"));
    if (g.extra === "wifi") {
      body.append(h("p", {class: "note wide", id: "wifiNote"}));
      extras.push(h("button", {type: "button", class: "btn small ghost", onclick: async () => {
        if (!(await confirmBox("Restart the plotter?", "It will be unreachable for about 20 seconds.", "Restart"))) return;
        try { await api.restart(); toast("Restarting…"); } catch (e) { toast(e.message, "err"); }
      }}, "Restart the plotter"));
    }
    const saveBtn = h("button", {type: "button", class: "btn primary small", onclick: () => save(g)}, "Save");
    const det = h("details", {class: "card setgroup", open: !!g.open, id: "set-" + g.id},
      h("summary", {}, h("h2", {text: g.title}), icon("chev")),
      g.note ? h("p", {class: "note", text: g.note}) : null, body, h("div", {class: "row"}, ...extras, saveBtn));
    form.append(det);
    g.saveBtn = saveBtn;
  }
  form.append(h("div", {class: "card"}, h("div", {class: "row"},
    h("button", {type: "button", class: "btn ghost", onclick: async () => {
      if (!(await confirmBox("Reset every setting?", "Speeds, pen angles, calibration and switches go back to the factory values. Wi-Fi details are kept.", "Reset", "danger"))) return;
      try { await api.resetSettings(); await loadSettings(); toast("Settings reset", "ok"); } catch (e) { toast(e.message, "err"); }
    }}, "Reset to factory settings"))));

  $("usbBtn").hidden = !api.canUsb();
  $("usbBtn").onclick = connectUsb;
  $("bleBtn").hidden = !api.canBluetooth();
  $("bleBtn").onclick = connectBluetooth;
  const linkNote = () => { const t = api.linkInfo(), el = $("linkNote"); el.hidden = !t; if (t) el.textContent = "Bluetooth: " + t; };
  on("status", linkNote);
  on("linkinfo", linkNote);
  initAppUpdate();
  initFirmwareUpdate();
  initAutoUpdate();
  $("backupBtn").onclick = () => {
    const st = Object.assign({}, S.settings);
    delete st.net; delete st.version;
    download("plotter-settings.json", JSON.stringify(st, null, 2), "application/json");
  };
  $("restoreBtn").onclick = () => $("restoreFile").click();
  $("restoreFile").onchange = async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      for (const k of ["net", "version", "saved", "restartNeeded", "rejected", "ssid", "pass", "apPass"]) delete obj[k];
      const r = await api.saveSettings(obj);
      S.settings = r;
      S.paper.set({area: {w: r.areaW, h: r.areaH}, home: homeXY(r)});
      fill();
      toast("Settings restored", "ok");
    } catch (err) { toast("Could not restore: " + err.message, "err"); }
  };
  for (const k of ["maxSpeed", "startSpeed", "accel"]) inputs[k].addEventListener("input", speedNote);
  on("settings", () => { fill(); speedNote(); });
  on("status", () => {
    const busy = moving();
    for (const g of GROUPS) { g.saveBtn.disabled = busy; if (g.testBtn) g.testBtn.disabled = busy; }
    const el = $("switchLive"), st = S.status;
    if (el && st) el.textContent = st.endstops ? `X ${st.endstopX ? "pressed" : "open"} · Y ${st.endstopY ? "pressed" : "open"}` : "";
  });
}

// The app's own files on the plotter: compared once per connection with the newest on the web, and updated file by file
function initAppUpdate() {
  let plan = null, told = false, busy = false, seen = null;
  const note = $("appNote"), row = $("appUpdRow"), btn = $("appUpdBtn"), prog = $("appProg"), fill = $("appFill");
  const show = text => { note.hidden = !text; note.textContent = text || ""; };
  async function check() {
    plan = null;
    row.hidden = true;
    const r = await checkApp();
    if (r.state === "same") show("App on the plotter: up to date.");
    else if (r.state === "update") {
      plan = r;
      show(`App on the plotter: a newer one is out. ${r.files} file${r.files === 1 ? "" : "s"} to send, ${kb(r.bytes)}` +
           (conn.mode === "ble" ? ` (over Bluetooth, about ${Math.max(5, Math.round(r.bytes / 6000))} s).` : "."));
      row.hidden = false;
      if (+(S.settings || {}).autoUpdate === 1) { told = true; setTimeout(() => btn.onclick(), 0); }      // "Update by itself": no need to ask
      else if (!told) { told = true; toast("A newer app is out for the plotter: Settings, About, Update the app on the plotter"); }
    } else if (r.state === "needs-firmware") show(`App on the plotter: a newer one is out, but it needs a newer firmware first (API level ${r.need}; this one is ${r.have}).`);
    else if (r.state === "old-firmware") show("App on the plotter: this firmware cannot take app updates. Flash the new firmware once (it carries the app).");
    else if (r.state === "no-source") show("App on the plotter: the newest copy is not reachable from here (" + r.error + ").");
    else show("");
  }
  on("conn", () => {
    const key = conn.mode + ":" + conn.label;
    if (key === seen || busy) return;
    seen = key;
    if (conn.mode === "demo") { show(""); row.hidden = true; return; }
    setTimeout(() => check().catch(() => {}), 1500);      // after the first status and settings
  });
  btn.onclick = async () => {
    if (!plan || busy) return;
    busy = true;
    btn.disabled = true;
    prog.hidden = false;
    try {
      const r = await updateApp(plan, (sent, total) => {
        const pc = total ? Math.round(sent * 100 / total) : 100;
        fill.style.width = pc + "%";
        prog.setAttribute("aria-valuenow", pc);
        show(`Updating the app on the plotter: ${kb(sent)} of ${kb(total)}`);
      });
      toast(`The plotter has the new app (${r.files} file${r.files === 1 ? "" : "s"}, ${kb(r.bytes)})`, "ok");
      emit("appupdated", r);
      await check();
      if (conn.mode === "http" && (await confirmBox("Use the new app now?", "This page came from the plotter. Reload it to use the new app.", "Reload"))) location.reload();
    } catch (e) {
      toast("Updating the app failed: " + e.message + ". The plotter keeps the app it had.", "err");
      show("App on the plotter: the update stopped (" + e.message + "). Try again.");
    } finally {
      busy = false;
      btn.disabled = false;
      prog.hidden = true;
    }
  };
}

// "Update by itself": what the plotter's own updater last did, and a button to have it look now
function initAutoUpdate() {
  const note = $("autoNote"), row = $("autoRow"), btn = $("autoChk");
  let timer = 0, seen = null;
  const ago = s => s < 90 ? "just now" : s < 5400 ? Math.round(s / 60) + " min ago" : Math.round(s / 3600) + " h ago";
  const inT = s => s < 5400 ? "in " + Math.max(1, Math.round(s / 60)) + " min" : "in " + Math.round(s / 3600) + " h";
  function text(u) {
    const parts = [];
    parts.push(u.on ? "Updates by itself: on." : "Updates by itself: off.");
    if (u.busy) parts.push(u.state[0].toUpperCase() + u.state.slice(1) + (u.total ? ` (${kb(u.done)} of ${kb(u.total)})` : "") + "…");
    else if (u.ago >= 0) parts.push(`Last look ${ago(u.ago)}: ${u.result}.`);
    if (u.waiting) parts.push("A new firmware is ready and installs once the plotter has not been used for 10 minutes.");
    if (u.on && !u.online) parts.push("It needs your home Wi-Fi to reach the internet (not the plotter's own network).");
    else if (u.on && !u.busy && u.next >= 0) parts.push(`Next look ${inT(u.next)}, if nobody is using it then.`);
    return parts.join(" ");
  }
  async function look() {
    clearTimeout(timer);
    if (conn.mode === "demo") { note.hidden = row.hidden = true; return; }
    let u;
    try { u = await api.web("GET", "/api/update"); } catch (e) { note.hidden = row.hidden = true; return; }      // an older firmware
    note.hidden = row.hidden = false;
    note.textContent = text(u);
    btn.disabled = u.busy;
    if (u.busy) timer = setTimeout(() => look().catch(() => {}), 2000);
    return u;
  }
  on("conn", () => {
    const key = conn.mode + ":" + conn.label;
    if (key === seen) return;
    seen = key;
    setTimeout(() => look().catch(() => {}), 3000);
  });
  on("settings", () => look().catch(() => {}));
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      await api.web("POST", "/api/update/check");
      note.textContent = "Looking for updates…";
      timer = setTimeout(() => look().catch(() => {}), 1500);
    } catch (e) { toast("Could not ask the plotter to look: " + e.message, "err"); btn.disabled = false; }
  };
}

// The firmware, over the air: compared once per connection (and again after an update) with the newest on the web
function initFirmwareUpdate() {
  let plan = null, told = false, busy = false, seen = null, waitingFor = null;
  const note = $("fwNote"), row = $("fwUpdRow"), btn = $("fwUpdBtn"), prog = $("fwProg"), fill = $("fwFill"), relNote = $("relNote");
  // what the newest release says it runs on, in words, and which of them this plotter is
  function showRelease(r) {
    if (!r.rel) { relNote.hidden = true; return; }
    const g = (title, x) => x.note ? h("p", {}, h("b", {text: title + (x.revs.length ? ` (revision ${x.revs.join(", ")})` : "") + ": "}), x.note) : null;
    relNote.replaceChildren(h("p", {}, h("b", {text: "Newest release"}), ` is for the ${r.rel.board} board. This plotter is hardware revision ${r.hw}: ` +
                                ({works: "it installs by itself.", manual: "it needs setting up by hand.", no: "not supported.", board: "a different board.", layout: "needs the USB cable."})[r.fit]),
                            g("Works on", r.rel.works), g("Works after setting up by hand", r.rel.manual), g("Does not work on", r.rel.no));
    relNote.hidden = false;
  }
  const show = text => { note.hidden = !text; note.textContent = text || ""; };
  const secs = bytes => Math.max(5, Math.round(bytes / (conn.mode === "ble" ? 6000 : 60000)));
  async function check() {
    plan = null;
    row.hidden = true;
    const r = await checkFirmware();
    if (waitingFor && r.from) {
      if (r.from === waitingFor) { toast("The new firmware is running", "ok"); waitingFor = null; }
      else if (r.up !== undefined && r.up < 60) { toast("The plotter restarted but still runs its old firmware: try the update again", "err"); waitingFor = null; }
    }
    showRelease(r);
    if (r.state === "same") show("Firmware: up to date.");
    else if (r.state === "manual") {
      plan = r;
      show(`Firmware: a newer one is out, but on this plotter it needs setting up by hand, so it is never installed by itself: ${r.why}`);
      row.hidden = false;
    } else if (r.state === "not-for") show(`Firmware: the newest one is not for this plotter (${r.why}).`);
    else if (r.state === "update") {
      plan = r;
      show(`Firmware: a newer one is out (${kb(r.size)} to send, about ${secs(r.size)} s; the plotter then restarts for a few seconds).`);
      row.hidden = false;
      if (!told) { told = true; toast("A newer firmware is out: Settings, About, Update the firmware"); }
    } else if (r.state === "old-firmware") show("Firmware: this one cannot update itself. Flash the new firmware file once; after that it can.");
    else show("");
  }
  on("conn", () => {
    const key = conn.mode + ":" + conn.label;
    if (key === seen || busy || waitingFor) return;
    seen = key;
    if (conn.mode === "demo") { show(""); row.hidden = true; return; }
    setTimeout(() => check().catch(() => {}), 2500);
  });
  fwCtl = {check: async () => { await check(); return plan; }, update: () => doUpdate(true)};
  btn.onclick = () => doUpdate(false);
  async function doUpdate(asked) {
    if (!plan || busy) return;
    const setup = plan.fit === "manual" ? ` On this plotter it then needs setting up by hand: ${plan.why}` : "";
    if (!asked && !(await confirmBox("Update the firmware?", `The plotter gets the new firmware (${kb(plan.size)}), then restarts and installs it, which takes a few seconds. Settings and drawings stay. Do not unplug it meanwhile.${setup}`, "Update"))) return;
    busy = true;
    btn.disabled = true;
    prog.hidden = false;
    try {
      await updateFirmware(plan, (sent, total) => {
        const pc = total ? Math.round(sent * 100 / total) : 100;
        fill.style.width = pc + "%";
        prog.setAttribute("aria-valuenow", pc);
        show(`Sending the new firmware: ${kb(sent)} of ${kb(total)}`);
      });
      waitingFor = plan.id;
      seen = null;
      // look every 5 s until it answers with the new id (a minute and a half at most: the install takes seconds)
      (async () => {
        for (let i = 0; i < 18 && waitingFor; i++) {
          await new Promise(r => setTimeout(r, 5000));
          if (waitingFor && conn.mode !== "demo") await check().catch(() => {});
        }
        if (waitingFor) { waitingFor = null; show("Firmware: the plotter has not come back yet. If it stays away, unplug it and plug it in again."); }
      })();
      show("Firmware: installing. The plotter restarts and comes back by itself in a few seconds.");
      row.hidden = true;
      toast("The plotter is installing the new firmware and will restart", "ok");
    } catch (e) {
      toast("Updating the firmware failed: " + e.message + ". The plotter keeps the firmware it has.", "err");
      show("Firmware: the update stopped (" + e.message + "). Try again.");
    } finally {
      busy = false;
      btn.disabled = false;
      prog.hidden = true;
    }
  }
}

// Versions and updates, opened from the status pill: what this app and the plotter's firmware are, how old, whether the newest
// release works on this plotter's hardware (what it works on, after setup, and not at all), and the switches that go with it.
let fwCtl = null;
export async function showVersions() {
  const v = appVersion(), demo = conn.mode === "demo" || !conn.mode;
  const body = [h("h3", {text: "This app"}),
    h("p", {text: `Build ${v.id || "dev"}: ${v.mark === "↑" ? "a newer one is out." : v.mark === "✓" ? "the newest." : "could not check for a newer one."}`})];
  let plan = null;
  if (demo) body.push(h("h3", {text: "Firmware"}), h("p", {text: "No plotter connected."}));
  else {
    const r = await checkFirmware();
    plan = r.state === "update" || r.state === "manual" ? await fwCtl.check() : null;
    const [runDate, newDate] = await Promise.all([r.from ? firmwareDate(r.from) : "", r.rel ? r.rel.date || firmwareDate(r.rel.id) : ""]);
    const verdict = {same: "up to date.", update: "a newer one is out, and it works on this plotter as it is.", manual: `a newer one is out; on this plotter it needs setting up by hand: ${r.why}`,
                     "not-for": `the newest one is not for this plotter (${r.why}).`, "old-firmware": "this firmware cannot update itself: flash the new file with the USB cable once.",
                     "no-source": "could not reach the update site.", unreachable: "the plotter did not answer."}[r.state] || "could not check.";
    body.push(h("h3", {text: "Firmware"}),
      h("p", {text: `This plotter runs ${r.from || r.id || "?"}${runDate ? `, published ${runDate}` : ", from before release dates were kept"}: ${verdict}`}));
    if (r.rel && r.state !== "same") body.push(h("p", {text: `Newest: ${r.rel.id}${newDate ? `, published ${newDate}` : ""} (${kb(r.rel.size)}).`}));
    if (r.rel) {
      const g = (title, x) => x.note ? h("p", {}, h("b", {text: title + (x.revs.length ? ` (revision ${x.revs.join(", ")})` : "") + ": "}), x.note) : null;
      body.push(h("p", {text: `The newest release is for the ${r.rel.board} board. This plotter is hardware revision ${r.hw}: ` +
                    ({works: "it installs by itself.", manual: "it needs setting up by hand.", no: "not supported.", board: "a different board.", layout: "it needs the USB cable."})[r.fit]}),
                g("Works on", r.rel.works), g("Works after setting up by hand", r.rel.manual), g("Does not work on", r.rel.no));
    }
    // the switches, saved on the plotter as they change
    const st = S.settings || {}, sw = (key, label) => {
      if (!(key in st)) return null;      // older firmware: not there
      const input = h("input", {type: "checkbox", id: "vsw-" + key});
      input.checked = +st[key] === 1;
      input.onchange = async () => {
        input.disabled = true;
        try { await api.saveSettings({[key]: input.checked ? 1 : 0}); await loadSettings(); toast("Saved on the plotter", "ok"); }
        catch (e) { input.checked = !input.checked; toast(e.message, "err"); }
        input.disabled = false;
      };
      return h("label", {class: "switch wide"}, input, h("span", {class: "track"}), h("span", {text: label}));
    };
    body.push(h("h3", {text: "On this plotter"}),
      sw("autoUpdate", "Update by itself (on your home Wi-Fi, never while in use)"),
      sw("logDetail", "Detailed logs (every command and how long it took)"),
      sw("cloudLog", "Send logs to the cloud log"));
  }
  const buttons = [...(v.mark === "↑" ? [{label: "Load the new app", value: "app"}] : []),
                   ...(plan ? [{label: "Update the firmware", value: "fw"}] : []), {label: "Close", value: null, kind: "primary"}];
  const pick = await dialog({title: "Versions and updates", body, buttons});
  if (pick === "app") location.reload();
  else if (pick === "fw") {
    if (await confirmBox("Update the firmware?", `The plotter gets the new firmware (${kb(plan.size)}), then restarts and installs it, which takes a few seconds. Settings and drawings stay. Do not unplug it meanwhile.${plan.fit === "manual" ? ` On this plotter it then needs setting up by hand: ${plan.why}` : ""}`, "Update")) {
      $("tab-settings").click();
      $("fwNote").scrollIntoView({block: "center"});      // the progress is shown there
      fwCtl.update();
    }
  }
}
