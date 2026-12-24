// Explains G-code in plain words: one sentence for the whole line and a note
// for every word in it. Given the state left by the lines before it (position,
// pen, absolute or relative, speed) the notes carry real distances and speeds.

const n = v => { const s = String(+(+v).toFixed(2)); return s === "-0" ? "0" : s; };
const mm = v => n(v) + " mm";
const deg = v => n(v) + "°";
const pt = (x, y) => `X ${n(x)}, Y ${n(y)}`;
const sideX = d => (d > 0 ? "to the right" : "to the left");
const sideY = d => (d > 0 ? "up the paper" : "down the paper");

export function newState(st = {}) {
  const hx = st.homeDirX >= 0 ? st.areaW ?? 80 : 0, hy = st.homeDirY >= 0 ? st.areaH ?? 80 : 0;
  return {abs: true, inch: false, x: hx, y: hy, hx, hy, pen: false, feed: 0, override: 100,
    penUp: st.penUp ?? 60, penDown: st.penDown ?? 80, drawSpeed: st.drawSpeed ?? 8, maxSpeed: st.maxSpeed ?? 8, areaW: st.areaW ?? 80, areaH: st.areaH ?? 80};
}

// Split a line the way the plotter does: notes out, line number off, then words.
export function parse(raw) {
  let s = String(raw == null ? "" : raw);
  const notes = [];
  const m117 = /^\s*(M117)(?:\s+(.*))?$/i.exec(s);
  if (m117) return {n: null, cmdText: m117[1], cmd: "M117", words: [], text: m117[2] || "", notes};
  const semi = s.indexOf(";");
  if (semi >= 0) { notes.push(s.slice(semi).trim()); s = s.slice(0, semi); }
  s = s.replace(/\([^)]*\)?/g, m => { notes.push(m); return " "; }).trim();
  const out = {n: null, cmdText: "", cmd: "", words: [], text: "", notes};
  const ln = /^N\d+(\s+|$)/i.exec(s);
  if (ln) { out.n = ln[0].trim(); s = s.slice(ln[0].length); }
  if (!s) return out;
  if (s[0] === "?") { out.cmdText = out.cmd = "?"; return out; }
  const c = /^([GM])\s*(\d+)/i.exec(s);
  if (!c) { out.cmdText = s; out.cmd = "bad"; return out; }
  out.cmdText = c[0].toUpperCase().replace(/\s/g, "");
  out.cmd = c[1].toUpperCase() + parseInt(c[2], 10);
  const rest = s.slice(c[0].length);
  if (["M0", "M1", "M600"].includes(out.cmd)) { out.text = rest.trim(); return out; }
  for (const w of rest.toUpperCase().matchAll(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))?/g))
    out.words.push({l: w[1], v: w[2] === undefined ? null : parseFloat(w[2]), text: w[1] + (w[2] === undefined ? "" : w[2])});
  return out;
}

const KIND = {X: "axis", Y: "axis", I: "arc", J: "arc", R: "arc", F: "speed"};

// What a line does to the state. Mirrors the firmware (machine.cpp).
function target(p, st) {
  const u = st.inch ? 25.4 : 1, w = l => p.words.find(q => q.l === l && q.v !== null);
  const X = w("X"), Y = w("Y");
  const tx = st.abs ? (X ? X.v * u : st.x) : st.x + (X ? X.v * u : 0);
  const ty = st.abs ? (Y ? Y.v * u : st.y) : st.y + (Y ? Y.v * u : 0);
  return {tx, ty, u, w};
}

function arcGeom(p, st) {
  const {tx, ty, u, w} = target(p, st), cw = p.cmd === "G2", R = w("R");
  let cx, cy;
  if (R) {
    const r = R.v * u, dx = tx - st.x, dy = ty - st.y, d = Math.hypot(dx, dy);
    if (d < 1e-4 || d > 2 * Math.abs(r) + 1e-3) return {tx, ty, bad: true};
    const hgt = Math.sqrt(Math.max(0, r * r - d * d / 4)), sgn = (cw !== (r < 0)) ? -1 : 1;
    cx = st.x + dx / 2 - sgn * hgt * dy / d;
    cy = st.y + dy / 2 + sgn * hgt * dx / d;
  } else {
    cx = st.x + (w("I") ? w("I").v * u : 0);
    cy = st.y + (w("J") ? w("J").v * u : 0);
  }
  const rad = Math.hypot(st.x - cx, st.y - cy);
  let sweep = Math.atan2(ty - cy, tx - cx) - Math.atan2(st.y - cy, st.x - cx);
  if (cw) sweep = -sweep;
  while (sweep <= 1e-6) sweep += 2 * Math.PI;
  return {tx, ty, cx, cy, rad, sweep, len: rad * sweep};
}

export function step(st, p) {
  const u = st.inch ? 25.4 : 1, w = l => p.words.find(q => q.l === l && q.v !== null);
  switch (p.cmd) {
    case "G0": case "G1": case "G2": case "G3": {
      const t = target(p, st), F = w("F");
      if (F && F.v > 0) st.feed = F.v * u;
      st.x = t.tx; st.y = t.ty;
      break;
    }
    case "G20": st.inch = true; break;
    case "G21": st.inch = false; break;
    case "G90": st.abs = true; break;
    case "G91": st.abs = false; break;
    case "G28": {
      const hx = p.words.some(q => q.l === "X"), hy = p.words.some(q => q.l === "Y");
      if (hx || !hy) st.x = st.hx || 0;
      if (hy || !hx) st.y = st.hy || 0;
      break;
    }
    case "G92": {
      const X = w("X"), Y = w("Y");
      if (!X && !Y) st.x = st.y = 0;
      if (X) st.x = X.v * u;
      if (Y) st.y = Y.v * u;
      break;
    }
    case "M3": case "M4": st.pen = true; break;
    case "M5": st.pen = false; break;
    case "M203": if (w("S")) st.maxSpeed = Math.min(1000, Math.max(0.5, w("S").v)); break;
    case "M220": st.override = Math.min(200, Math.max(10, w("S") ? w("S").v : 100)); break;
    case "M281": if (w("U")) st.penUp = w("U").v; if (w("D")) st.penDown = w("D").v; break;
    case "M282": st.pen = false; break;
  }
  return st;
}

const speedOf = (p, st) => {
  const base = p.cmd === "G0" ? st.maxSpeed : Math.min(st.maxSpeed, st.feed > 0 ? st.feed / 60 : st.drawSpeed);
  return base * st.override / 100;
};
const speedNote = st => (st.override !== 100 ? ` (after the ${n(st.override)}% speed override)` : "");

// Plain commands: [what the line does, {letter: [name, note(value)]}]
const SIMPLE = {
  G20: ["Switch to inches: every distance from here on is read as inches (1 in = 25.4 mm)."],
  G21: ["Switch to millimetres: every distance from here on is read as millimetres. This is the normal setting."],
  G90: ["Absolute positions: X and Y from here on are measured from the bottom-left corner of the drawing area. This is the normal setting."],
  G91: ["Relative positions: X and Y from here on are distances from wherever the pen is, not places on the paper."],
  M17: ["Switch the motors on so they hold their position."],
  M18: ["Switch the motors off. The gears hold the pen where it is, and the motors stay cool."],
  M84: ["Switch the motors off (the same as M18)."],
  M112: ["Emergency stop: stop at once, even in the middle of a move, and lift the pen."],
  M114: ["Ask the plotter where the pen is and whether it is up or down."],
  M115: ["Ask the plotter for its firmware name and version."],
  M119: ["Ask the plotter whether each limit switch is pressed."],
  M400: ["Wait until every earlier move has finished. Nothing else happens."],
  M500: ["Save the current settings to the plotter's memory, so they are still there after the power has been off."],
  M501: ["Load the saved settings again, throwing away any changes that were not saved."],
  M502: ["Go back to the factory settings. They are not kept through a power cut until M500 is sent."],
  M503: ["Ask the plotter to list its settings."],
  M552: ["Ask the plotter for its Wi-Fi name and address."],
  M999: ["Clear an alarm, for example after a limit switch was hit, so the plotter accepts moves again."],
  "?": ["Ask for a one-line status: position, pen, and whether home is set."],
};
const CMDNAME = {
  G0: "Travel move", G1: "Straight line", G2: "Clockwise arc", G3: "Anticlockwise arc", G4: "Wait", G20: "Inches", G21: "Millimetres",
  G28: "Find home", G90: "Absolute positions", G91: "Relative positions", G92: "Set position",
  M0: "Pause", M1: "Pause", M600: "Pause for a pen change", M3: "Pen down", M4: "Pen down", M5: "Pen up", M17: "Motors on", M18: "Motors off", M84: "Motors off",
  M92: "Steps per millimetre", M112: "Emergency stop", M114: "Report position", M115: "Report firmware", M117: "Show a message", M119: "Report switches",
  M203: "Top speed", M204: "Acceleration", M205: "Starting speed", M211: "Soft limits", M220: "Speed override", M280: "Servo angle", M281: "Pen angles", M282: "Pen load",
  M400: "Wait for moves", M500: "Save settings", M501: "Load settings", M502: "Factory settings", M503: "Report settings", M552: "Report Wi-Fi", M999: "Clear alarm", "?": "Status",
};
const CMDWHY = {
  G0: "G means a movement command. 0 is the quick one: go there by the straight path at top speed, used for getting from one stroke to the next.",
  G1: "G means a movement command. 1 is the careful one: a straight line at the drawing speed, used for the strokes themselves.",
  G2: "G means a movement command. 2 is an arc that turns clockwise, like the hands of a clock.",
  G3: "G means a movement command. 3 is an arc that turns anticlockwise.",
  G4: "G4 is a dwell: the plotter stands still for a set time, then carries on.",
  G28: "G28 sends the plotter to find home. With limit switches it creeps to each switch and takes that as the home corner. Without switches it calls the pen's current place home.",
  G92: "G92 renames the place where the pen is now, without moving it. It is how home is set by hand.",
  M0: "M means a machine command. 0 stops the drawing and waits for the Continue button.",
  M1: "M means a machine command. 1 stops the drawing and waits for the Continue button (the same as M0 here).",
  M600: "M600 is the pen-change pause: the drawing stops and waits for the Continue button.",
  M3: "M means a machine command. On a pen plotter, 3 lowers the pen onto the paper.",
  M4: "M4 lowers the pen, the same as M3 on this plotter.",
  M5: "M means a machine command. 5 lifts the pen off the paper.",
  M92: "M92 tells the plotter how many motor steps make one millimetre. It is the calibration that makes a 50 mm line measure 50 mm.",
  M117: "M117 shows a line of text at the top of this page.",
  M203: "M203 sets the fastest the pen may ever move.",
  M204: "M204 sets how briskly the pen speeds up and slows down.",
  M205: "M205 sets the speed a move starts from before it ramps up.",
  M211: "M211 switches the soft limits on or off: with them on, the plotter refuses moves outside the drawing area.",
  M220: "M220 scales every speed by a percentage. It acts at once, even on a drawing that is running.",
  M280: "M280 turns the pen servo straight to an angle, without changing the saved pen-up or pen-down angle.",
  M281: "M281 sets the two angles the servo uses for pen up and pen down, and with L how many degrees short of pen down the pen load position is.",
  M282: "M282 lowers the pen holder to the pen load position: a few degrees short of pen down. Put a card under the pen, let the pen rest on it and tighten the clamp. Pen down then presses a little harder than the card did.",
};

function cmdPart(p) {
  const name = CMDNAME[p.cmd] || "Unknown command";
  const why = CMDWHY[p.cmd] || (SIMPLE[p.cmd] ? SIMPLE[p.cmd][0] : "The plotter does not know this command and will answer with an error.");
  return {text: p.cmdText, kind: p.cmd === "bad" || !CMDNAME[p.cmd] ? "bad" : "cmd", name, detail: why};
}

// Explain one line. st is the state before the line; it is not changed.
export function explain(raw, st0) {
  const st = st0 || newState(), p = typeof raw === "string" ? parse(raw) : raw, parts = [];
  const live = !!st0;                        // without a state, values are explained without positions
  const u = st.inch ? 25.4 : 1, unit = st.inch ? "in" : "mm";
  const val = v => (st.inch ? `${n(v)} in (${mm(v * 25.4)})` : mm(v));
  if (p.n) parts.push({text: p.n, kind: "n", name: "Line number", detail: "A label for the line. The plotter skips it; some programs add them so a line can be found again."});
  let summary = "";
  const add = (w, name, detail) => parts.push({text: w.text, kind: KIND[w.l] || "val", name, detail});
  const unknown = w => add(w, "Not used", `${p.cmdText} takes no ${w.l} word, so the plotter ignores this.`);

  if (!p.cmd) {
    summary = p.notes.length ? "A note for people. The plotter skips the whole line." : "An empty line. The plotter skips it.";
  } else if (p.cmd === "bad" || !CMDNAME[p.cmd]) {
    parts.push(cmdPart(p));
    summary = "The plotter does not understand this line and will answer with an error.";
    for (const w of p.words) add(w, "Unread", "Not read, because the command is not understood.");
  } else if (p.cmd === "M117") {
    parts.push(cmdPart(p));
    if (p.text) parts.push({text: p.text, kind: "text", name: "Message", detail: "The words to show. Everything after M117 is taken as typed."});
    summary = p.text ? `Show the message "${p.text}" at the top of the page.` : "Clear the message at the top of the page.";
  } else if (["M0", "M1", "M600"].includes(p.cmd)) {
    parts.push(cmdPart(p));
    if (p.text) parts.push({text: p.text, kind: "text", name: "Message", detail: "Shown on the page while the plotter waits, so you know what it is waiting for."});
    summary = `Pause the drawing${p.text ? ` and show "${p.text.replace(/\.$/, "")}"` : ""}. The pen lifts and the plotter waits until Continue is pressed, then goes back to where it was.`;
  } else if (["G0", "G1", "G2", "G3"].includes(p.cmd)) {
    parts.push(cmdPart(p));
    const arc = p.cmd === "G2" || p.cmd === "G3", t = arc ? arcGeom(p, st) : target(p, st);
    const dx = t.tx - st.x, dy = t.ty - st.y, dist = Math.hypot(dx, dy), has = l => p.words.some(q => q.l === l && q.v !== null);
    const after = Object.assign({}, st);
    step(after, p);
    const sp = speedOf(p, after);
    for (const w of p.words) {
      const horiz = w.l === "X", d = horiz ? dx : dy, side = horiz ? sideX : sideY, cur = horiz ? st.x : st.y;
      if (w.l === "X" || w.l === "Y") {
        const axis = horiz ? "X runs across the paper, left to right." : "Y runs up the paper, from the bottom edge.";
        if (w.v === null) add(w, horiz ? "Across" : "Up", `${axis} The number after ${w.l} says where to go, in ${unit}.`);
        else if (!live) add(w, horiz ? "Across" : "Up", `${axis} ${st.abs ? `Go to ${w.l} = ${val(w.v)} from the bottom-left corner` : `Move ${val(Math.abs(w.v))} ${side(w.v)}`}.`);
        else if (st.abs) add(w, horiz ? "Target X" : "Target Y", `${axis} Go to ${w.l} = ${val(w.v)}, measured from the bottom-left corner. The pen is at ${w.l} ${n(cur)} now, so that is ${Math.abs(d) < 0.005 ? "no movement on this axis" : mm(Math.abs(d)) + " " + side(d)}.`);
        else add(w, horiz ? "Shift in X" : "Shift in Y", `${axis} Relative mode (G91) is on, so this is a distance, not a place: ${Math.abs(d) < 0.005 ? "no movement" : val(Math.abs(w.v)) + " " + side(d)}, from ${w.l} ${n(cur)} to ${w.l} ${n(cur + d)}.`);
      } else if (w.l === "F") {
        if (w.v === null) add(w, "Speed", "F is the feed rate: the speed for drawing, in millimetres per minute. Divide by 60 for mm per second.");
        else {
          const f = w.v * u / 60;
          let note = `F is the feed rate. ${n(w.v)} ${unit} per minute is ${n(f)} mm per second.`;
          if (p.cmd === "G0") note += " A G0 travel always runs at top speed, so this only takes effect on the drawing moves that follow.";
          else if (f > st.maxSpeed + 1e-6) note += ` That is above the top speed, so the plotter holds it to ${n(st.maxSpeed)} mm per second.`;
          note += " It stays in force for the following lines until another F appears.";
          add(w, "Speed", note);
        }
      } else if (arc && (w.l === "I" || w.l === "J")) {
        const ax = w.l === "I" ? "X" : "Y";
        if (w.v === null || !live || t.bad) add(w, "Arc centre " + ax, `Where the centre of the arc is, measured in ${ax} from the point the arc starts at (not from home).`);
        else add(w, "Arc centre " + ax, `The centre of the arc is ${Math.abs(w.v) < 1e-9 ? `level with the start point in ${ax}` : `${val(Math.abs(w.v))} ${(w.l === "I" ? sideX : sideY)(w.v)} of where the pen starts`}, which puts it at ${ax} ${n(w.l === "I" ? t.cx : t.cy)}. I and J are always measured from the start point, never from home.`);
      } else if (arc && w.l === "R") {
        if (w.v === null) add(w, "Radius", "The radius of the arc. The plotter works out the centre itself.");
        else add(w, "Radius", `The arc has a radius of ${val(Math.abs(w.v))}. The plotter works out the centre itself${w.v < 0 ? "; a negative radius asks for the long way round" : ", taking the shorter of the two possible arcs"}.`);
      } else unknown(w);
    }
    const penNote = st.pen ? "" : " The pen is up, so nothing is drawn.";
    if (!live) {
      summary = {G0: "Travel quickly in a straight line to the place given, without changing the pen.", G1: "Move in a straight line to the place given, at the drawing speed. With the pen down this draws a line.",
        G2: "Move along a clockwise arc to the place given. With the pen down this draws a curve.", G3: "Move along an anticlockwise arc to the place given. With the pen down this draws a curve."}[p.cmd];
    } else if (arc) {
      const turn = p.cmd === "G2" ? "clockwise" : "anticlockwise";
      if (t.bad) summary = "This arc cannot be made: the radius is too small to reach the end point. The plotter will answer with an error.";
      else {
        const full = Math.abs(t.sweep - 2 * Math.PI) < 1e-3;
        summary = `${st.pen ? "Draw" : "Move along"} ${full ? `a full ${turn} circle` : `${turn === "clockwise" ? "a" : "an"} ${turn} arc`} of radius ${mm(t.rad)} around the point ${pt(t.cx, t.cy)}, ${full ? "back to where it started" : `ending at ${pt(t.tx, t.ty)}`}. `
          + `${full ? "" : `That is ${deg(t.sweep * 180 / Math.PI)} of a circle, `}${mm(t.len)} of travel at ${n(sp)} mm per second${speedNote(st)}, about ${n(t.len / sp)} s.${penNote}`;
      }
    } else if (dist < 0.005) {
      summary = `The pen is already at ${pt(t.tx, t.ty)}, so nothing moves.` + (has("F") ? " The speed is still noted for the lines that follow." : "");
    } else if (p.cmd === "G0") {
      summary = `Travel in a straight line to ${pt(t.tx, t.ty)}: ${mm(dist)} at top speed (${n(sp)} mm per second${speedNote(st)}), about ${n(dist / sp)} s. ${st.pen ? "The pen is down, so this leaves a line on the paper." : "The pen is up, so nothing is drawn."}`;
    } else {
      summary = `${st.pen ? "Draw a straight line" : "Move in a straight line"} to ${pt(t.tx, t.ty)}: ${mm(dist)} at ${n(sp)} mm per second${speedNote(st)}, about ${n(dist / sp)} s.${penNote}`;
    }
    if (live && st.abs && !arc && dist >= 0.005 && has("X") !== has("Y"))
      summary += has("X") ? ` Y is not given, so it stays at ${n(st.y)}.` : ` X is not given, so it stays at ${n(st.x)}.`;
    if (live && !t.bad && (t.tx < -0.01 || t.ty < -0.01 || t.tx > st.areaW + 0.01 || t.ty > st.areaH + 0.01))
      summary += ` This ends outside the ${n(st.areaW)} × ${n(st.areaH)} mm drawing area.`;
  } else if (p.cmd === "G4") {
    parts.push(cmdPart(p));
    const S = p.words.find(w => w.l === "S" && w.v !== null), P = p.words.find(w => w.l === "P" && w.v !== null);
    for (const w of p.words) {
      if (w.l === "S") add(w, "Seconds", w.v === null ? "How long to wait, in seconds." : `Wait ${n(w.v)} second${w.v === 1 ? "" : "s"}.`);
      else if (w.l === "P") add(w, "Milliseconds", w.v === null ? "How long to wait, in thousandths of a second." : `Wait ${n(w.v)} milliseconds, which is ${n(w.v / 1000)} s.${S ? " S is given too, and S wins." : ""}`);
      else unknown(w);
    }
    const ms = S ? S.v * 1000 : P ? P.v : null;
    summary = ms === null ? "Stand still for the time given, then carry on." : `Stand still for ${n(ms / 1000)} s, then carry on. Often used to let the pen settle or the ink flow.`;
  } else if (p.cmd === "G28") {
    parts.push(cmdPart(p));
    const hx = p.words.some(w => w.l === "X"), hy = p.words.some(w => w.l === "Y");
    for (const w of p.words) {
      if (w.l === "X" || w.l === "Y") add(w, "Only " + w.l, `Home just the ${w.l} axis. With neither X nor Y, both are homed.`);
      else unknown(w);
    }
    summary = `Find home for ${hx === hy ? "both axes" : hx ? "X only" : "Y only"}. With limit switches the pen creeps to the switch and that becomes the home corner. Without them, where the pen is now becomes home.`;
  } else if (p.cmd === "G92") {
    parts.push(cmdPart(p));
    for (const w of p.words) {
      if (w.l === "X" || w.l === "Y") add(w, "Call this " + w.l, w.v === null ? `The new ${w.l} value for where the pen is.` : `From now on the pen's current place counts as ${w.l} = ${val(w.v)}. Nothing moves.`);
      else unknown(w);
    }
    const X = p.words.find(w => w.l === "X" && w.v !== null), Y = p.words.find(w => w.l === "Y" && w.v !== null);
    summary = !X && !Y ? "Call the place where the pen is now X 0, Y 0. Nothing moves."
      : `Rename the place where the pen is now to ${[X && "X " + n(X.v * u), Y && "Y " + n(Y.v * u)].filter(Boolean).join(", ")}. Nothing moves; every later position is measured from the new zero.`;
  } else if (p.cmd === "M3" || p.cmd === "M4") {
    parts.push(cmdPart(p));
    const S = p.words.find(w => w.l === "S" && w.v !== null);
    for (const w of p.words) {
      if (w.l === "S") add(w, "Servo angle", w.v === null ? "The servo angle for this stroke, in degrees. It sets how hard the pen presses." : `Lower the pen to a servo angle of ${deg(w.v)} for this stroke, instead of the saved pen-down angle${live ? ` (${deg(st.penDown)})` : ""}. The angle sets how hard the pen presses.`);
      else unknown(w);
    }
    summary = `Lower the pen onto the paper${S ? ` at a servo angle of ${deg(S.v)}` : live ? ` at the saved pen-down angle, ${deg(st.penDown)}` : ""}. The plotter waits a moment for it to settle. Moves after this draw.`;
  } else if (p.cmd === "M5") {
    parts.push(cmdPart(p));
    for (const w of p.words) unknown(w);
    summary = `Lift the pen off the paper${live ? ` (servo to ${deg(st.penUp)})` : ""}. Moves after this do not draw.`;
  } else if (p.cmd === "M282") {
    parts.push(cmdPart(p));
    for (const w of p.words) unknown(w);
    summary = "Lower the pen holder to the pen load position, a few degrees short of pen down, for clamping a pen that rests on a card. Moves after this do not draw.";
  } else if (p.cmd === "M92") {
    parts.push(cmdPart(p));
    for (const w of p.words) {
      if (w.l === "X" || w.l === "Y") add(w, "Steps per mm, " + w.l, w.v === null ? `Motor steps for one millimetre on the ${w.l} axis.` : `The ${w.l} motor takes ${n(w.v)} steps to move the pen one millimetre.`);
      else if (w.l === "S") add(w, "Steps per mm, both", w.v === null ? "Motor steps for one millimetre, on both axes." : `Both motors take ${n(w.v)} steps to move the pen one millimetre.`);
      else unknown(w);
    }
    summary = p.words.length ? "Change the scale: how many motor steps make one millimetre. Not kept through a power cut until M500 is sent." : "Report the steps per millimetre.";
  } else if (["M203", "M204", "M205", "M211", "M220", "M280", "M281"].includes(p.cmd)) {
    parts.push(cmdPart(p));
    const spec = {
      M203: {S: ["Top speed", v => `No move goes faster than ${n(v)} mm per second.`, "The top speed in mm per second."]},
      M204: {S: ["Acceleration", v => `Speed changes by ${n(v)} mm per second, every second. Lower is gentler on the motors.`, "The acceleration in mm per second squared."]},
      M205: {S: ["Starting speed", v => `Moves start at ${n(v)} mm per second and ramp up from there.`, "The starting speed in mm per second."]},
      M211: {S: ["On or off", v => (v ? "1 switches the soft limits on." : "0 switches the soft limits off."), "1 for on, 0 for off."]},
      M220: {S: ["Percent", v => `Run at ${n(Math.min(200, Math.max(10, v)))}% of the planned speeds${v < 10 || v > 200 ? " (the plotter keeps it between 10 and 200)" : ""}.`, "The percentage: 100 is normal, 50 is half speed."]},
      M280: {S: ["Servo angle", v => `Turn the servo to ${deg(v)}.`, "The angle to turn the servo to: 0 to 180 is the usual range, and the plotter accepts -90 to 270."]},
      M281: {U: ["Pen-up angle", v => `The servo angle for pen up becomes ${deg(v)}.`, "The servo angle for pen up."], D: ["Pen-down angle", v => `The servo angle for pen down becomes ${deg(v)}.`, "The servo angle for pen down."]},
    }[p.cmd];
    for (const w of p.words) {
      const s = spec[w.l];
      if (s) add(w, s[0], w.v === null ? s[2] : s[1](w.v));
      else unknown(w);
    }
    const got = p.words.filter(w => spec[w.l] && w.v !== null);
    const said = got.map(w => spec[w.l][1](w.v)).join(" ");
    const keep = " Not kept through a power cut until M500 is sent.";
    summary = {
      M203: got.length ? "Set the top speed. " + said + keep : "Report the settings.",
      M204: got.length ? "Set the acceleration. " + said + keep : "Report the settings.",
      M205: got.length ? "Set the starting speed. " + said + keep : "Report the settings.",
      M211: got.length ? `Soft limits ${got[0].v ? "on: moves outside the drawing area are refused" : "off: moves outside the drawing area are allowed"}.` + keep : "Report whether the soft limits are on.",
      M220: got.length ? "Speed override. " + said + " It acts at once, even while drawing, and is back to 100% after a restart." : "Put the speed override back to 100%.",
      M280: got.length ? `Turn the pen servo straight to ${deg(got[0].v)}, to try a pen height. The saved pen-up and pen-down angles do not change.` : "Report the servo angle.",
      M281: got.length ? "Set the pen angles. " + said + keep : "Report the settings.",
    }[p.cmd];
  } else {
    parts.push(cmdPart(p));
    for (const w of p.words) unknown(w);
    summary = SIMPLE[p.cmd][0];
  }
  for (const note of p.notes) parts.push({text: note, kind: "note", name: "Note", detail: "A note for people. The plotter skips it."});
  const next = Object.assign({}, st);
  if (p.cmd && p.cmd !== "bad") step(next, p);
  return {parts, summary, name: p.cmd ? CMDNAME[p.cmd] || "Unknown" : "Note", next};
}

// State before line i of a list of lines, with snapshots so scrubbing stays quick.
export function makeTimeline(lines, settings) {
  const every = 200, snaps = [newState(settings)];
  let built = 0;                                   // snaps cover lines [0, built)
  const run = (st, a, b) => { for (let i = a; i < b; i++) step(st, parse(lines[i])); return st; };
  return {
    lines,
    stateAt(i) {
      i = Math.max(0, Math.min(lines.length, i));
      const k = Math.floor(i / every);
      while (snaps.length <= k) { snaps.push(run(Object.assign({}, snaps.at(-1)), built, built + every)); built += every; }
      return run(Object.assign({}, snaps[k]), k * every, i);
    },
    explain(i) { return explain(lines[i], this.stateAt(i)); },
  };
}
