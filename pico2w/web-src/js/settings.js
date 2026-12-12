// Settings screen, generated from a schema. Each card saves its own fields.
import {$, h, icon, toast, on, emit, download, confirmBox} from "./util.js";
import {S, loadSettings, send, moving} from "./app.js";
import {api, conn} from "./api.js";
import {homeXY} from "./geom.js";

const CORNERS = {bl: [-1, -1], tl: [-1, 1], br: [1, -1], tr: [1, 1]};
const cornerOf = st => (st.homeDirY >= 0 ? "t" : "b") + (st.homeDirX >= 0 ? "r" : "l");

const GROUPS = [
  {id: "paper", title: "Drawing area", open: true, note: "How far the pen can travel from home, and which corner home is: the corner the pen is parked in when you switch on. Drawings are scaled to fit inside the area and always come out the right way up.", fields: [
    ["homeCorner", "Home corner", "select", [["bl", "Bottom left"], ["tl", "Top left"], ["br", "Bottom right"], ["tr", "Top right"]]],
    ["areaW", "Width (X)", "mm", {min: 5, max: 2000, step: 1}],
    ["areaH", "Height (Y)", "mm", {min: 5, max: 2000, step: 1}]],
    extra: "usePos"},
  {id: "pen", title: "Pen", note: "Angles are servo degrees. Try them with the slider on the Control screen.", fields: [
    ["penUp", "Pen up angle", "°", {min: 0, max: 180, step: 1}],
    ["penDown", "Pen down angle", "°", {min: 0, max: 180, step: 1}],
    ["penRate", "Pen speed", "°/s", {min: 5, max: 1000, step: 5}],
    ["penSettleMs", "Wait after moving", "ms", {min: 0, max: 2000, step: 10}]],
    extra: "penTest"},
  {id: "speed", title: "Speed", note: "If a motor buzzes and loses its place, lower the start speed and acceleration first, then the top speed.", fields: [
    ["maxSpeed", "Top speed", "mm/s", {min: 0.5, max: 40, step: 0.5}],
    ["drawSpeed", "Drawing speed", "mm/s", {min: 0.5, max: 40, step: 0.5}],
    ["startSpeed", "Start speed", "mm/s", {min: 0.1, max: 40, step: 0.1}],
    ["accel", "Acceleration", "mm/s²", {min: 0.5, max: 500, step: 0.5}],
    ["idleReleaseS", "Motors off after idle", "s", {min: 0, max: 3600, step: 1}]]},
  {id: "calib", title: "Calibration", note: "Draw the 50 mm square from the Draw screen, measure it, and enter what you measured.", fields: [
    ["stepsPerMmX", "Steps per mm, X", "", {min: 1, max: 4000, step: 0.01}],
    ["stepsPerMmY", "Steps per mm, Y", "", {min: 1, max: 4000, step: 0.01}],
    ["invertX", "Reverse X direction", "bool"],
    ["invertY", "Reverse Y direction", "bool"]],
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
    ["apPass", "Password for the plotter's own network", "password", {maxlength: 32, autocomplete: "new-password", placeholder: "unchanged"}]],
    extra: "wifi"},
];
const inputs = {};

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
    : net.ap ? `The plotter is running its own network "${net.ssid}" at ${net.ip}. Enter your Wi-Fi name and password, save, then restart it. Each time it is switched on it runs its own network for 20 seconds first: join it then and it stays that way, so you can always get in. If nobody joins, it moves to your Wi-Fi and asks for the address ending in the number above (200 gives something like 192.168.1.200; 0 lets the router choose), taking it only if nothing else answers there. It moves to your Wi-Fi (so put your phone back on your own Wi-Fi before restarting, or it may rejoin the plotter and hold it here); if that fails it comes back as its own network.`
    : `Connected to "${net.ssid}" at ${net.ip} (also http://penplotter.local). Clear the network name and save to go back to its own network.`;
  $("aboutNote").textContent = `Firmware ${st.version || "?"} · connected by ${conn.label || "-"}` + (net.ip ? ` · ${net.ip}` : "");
}

async function save(group) {
  const out = {};
  let moved = false;
  for (const [key, , kind] of group.fields) {
    const input = inputs[key];
    if (key === "homeCorner") {
      // Moving home to the other end of an axis also turns that axis round, so that
      // X still grows to the right and Y still grows up the page as you look at it.
      const [dx, dy] = CORNERS[input.value] || CORNERS.bl, st = S.settings;
      out.homeDirX = dx; out.homeDirY = dy;
      if ((dx >= 0) !== (st.homeDirX >= 0)) { out.invertX = st.invertX ? 0 : 1; moved = true; }
      if ((dy >= 0) !== (st.homeDirY >= 0)) { out.invertY = st.invertY ? 0 : 1; moved = true; }
    }
    else if (kind === "bool") out[key] = input.checked ? 1 : 0;
    else if (kind === "password") { if (input.value) out[key] = input.value; }
    else if (input.value !== "" || kind === "text") out[key] = input.value;
  }
  try {
    const r = await api.saveSettings(out);
    S.settings = r;
    S.paper.set({area: {w: r.areaW, h: r.areaH}, home: homeXY(r)});
    fill();
    emit("settings");
    if (moved && !r.rejected) {
      // without switches the plotter cannot know where the pen is: take its present place as the new home
      if (!r.endstops) await send("G28");
      toast(r.endstops ? "Home corner changed. Press Find home before drawing." : "Home corner changed. Park the pen in that corner, then press Set home here on the Control screen.", "ok");
      return r;
    }
    if (r.rejected) toast("Not accepted (out of range): " + r.rejected, "err");
    else if (r.saved === false) toast("Changed, but the plotter could not store it", "err");
    else toast(r.restartNeeded ? "Saved. Restart the plotter to use the new Wi-Fi settings." : "Saved on the plotter: it will remember this", "ok");
    return r;
  } catch (e) { toast(e.message, "err"); return null; }
}

export function initSettings({connectUsb}) {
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
      h("button", {type: "button", class: "btn small ghost", onclick: () => send("M280 S" + inputs.penDown.value)}, "Try down"));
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
  on("settings", fill);
  on("status", () => {
    const busy = moving();
    for (const g of GROUPS) g.saveBtn.disabled = busy;
    const el = $("switchLive"), st = S.status;
    if (el && st) el.textContent = st.endstops ? `X ${st.endstopX ? "pressed" : "open"} · Y ${st.endstopY ? "pressed" : "open"}` : "";
  });
}
