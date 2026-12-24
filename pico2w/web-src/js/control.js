// Control screen: jog pad, home, go-to, live speed and pen angle.
import {$, segmented, toast, prefs, on, emit, clamp, debounce, dialog} from "./util.js";
import {homeXY} from "./geom.js";
export const cornerName = st => (st.homeDirY >= 0 ? "top" : "bottom") + "-" + (st.homeDirX >= 0 ? "right" : "left");
import {S, send, canJog, loadSettings} from "./app.js";
import {api} from "./api.js";

export function initControl() {
  // the guide starts open for a first-time visitor, then remembers how it was left
  const guide = $("guide");
  guide.open = prefs.get("guideOpen", true);
  guide.addEventListener("toggle", () => prefs.set("guideOpen", guide.open));
  const stepSeg = segmented($("stepSeg"), "step", v => { S.step = +v; prefs.set("step", S.step); });
  stepSeg.set(S.step);

  const jog = (dx, dy) => {
    if (!canJog() || (S.status && S.status.queued > 3)) return;
    send(["G91", `G0 X${+(dx * S.step).toFixed(2)} Y${+(dy * S.step).toFixed(2)}`, "G90"]);
  };
  // press and hold repeats (not for 25 mm steps: too easy to hit an end stop)
  for (const b of document.querySelectorAll(".jog[data-dx]")) {
    let timer = null;
    const stop = () => { clearInterval(timer); clearTimeout(timer); timer = null; b.classList.remove("held"); };
    b.addEventListener("pointerdown", e => {
      if (e.button) return;
      b.classList.add("held");
      jog(+b.dataset.dx, +b.dataset.dy);
      if (S.step <= 5) timer = setTimeout(() => { timer = setInterval(() => jog(+b.dataset.dx, +b.dataset.dy), 260); }, 450);
    });
    for (const t of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(t, stop);
    b.addEventListener("click", e => { if (e.detail === 0) jog(+b.dataset.dx, +b.dataset.dy); });   // keyboard activation
    b.addEventListener("contextmenu", e => e.preventDefault());
  }
  document.addEventListener("keydown", e => {
    if (e.target.closest("input,textarea,select,[role=radio],[role=tab],dialog") || e.ctrlKey || e.metaKey || e.altKey) return;
    if ($("p-control").hidden) return;
    const d = {ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]}[e.key];
    if (d) { e.preventDefault(); jog(d[0], d[1]); }
    else if (e.key === "PageUp") { e.preventDefault(); send("M5"); }
    else if (e.key === "PageDown") { e.preventDefault(); send("M3"); }
  });

  // Home and the far corner come from the settings: never move by settings that are not this plotter's (still loading).
  const settingsReady = () => {
    const st = S.status, have = S.settings;
    // demo settings carry no cfg, and another plotter's carry another id; a cfg that differs only because
    // a save here is newer than the last status is fine
    if (!st || st.cfg === undefined || (have && have.cfg !== undefined && have.id === st.id)) return true;
    toast("Still reading the plotter's settings. Try again in a moment.", "err");
    loadSettings().catch(() => {});
    return false;
  };
  const hxy = () => { const [x, y] = homeXY(S.settings); return `X${x} Y${y}`; };
  const goHome = () => {
    if (!settingsReady()) return;
    const [x, y] = homeXY(S.settings), st = S.status;
    // the position is counted, not measured: after a skipped motor the plotter can believe it is home while the pen is not
    if (st && st.state === "idle" && Math.hypot(st.x - x, st.y - y) < 0.05)
      toast(`The plotter counts itself as home already. If the pen is not in the ${cornerName(S.settings)} corner, a motor skipped: move it there with the arrows, press Set home, and lower the top speed in Settings.`, "err");
    send(["M5", "G90", "G0 " + hxy()]);
  };
  $("goHome").onclick = goHome;
  // The corner opposite home: the far end of both axes, as far as the drawing area goes.
  const maxXY = st => { const [hx, hy] = homeXY(st); return [hx > 0 ? 0 : st.areaW, hy > 0 ? 0 : st.areaH]; };
  $("penUpBtn").onclick = () => send("M5");
  $("penDownBtn").onclick = () => send("M3");
  $("penLoadBtn").onclick = () => { send("M282"); toast("Pen load: slide a card under the pen, let the pen rest on it, and tighten the clamp. Then Pen up."); };
  $("setHomeBtn").onclick = async () => {
    const what = await dialog({title: "Set home", body: `This changes home to the pen's current location. Home is the ${cornerName(S.settings)} corner of the drawing area.`,
      buttons: [{label: "Cancel", value: null, kind: "ghost"}, {label: "Go Home", value: "go"}, {label: "Set Home", value: "set", kind: "primary"}]});
    if (what === "set") { if (settingsReady() && await send("G92 " + hxy())) toast("Home set here", "ok"); }
    else if (what === "go") goHome();
  };
  $("setMaxBtn").onclick = async () => {
    const what = await dialog({title: "Set max", body: "This sets the max X and Y of the drawing area to the pen's current position. Drive the pen to the corner opposite home first.",
      buttons: [{label: "Cancel", value: null, kind: "ghost"}, {label: "Go to Max", value: "go"}, {label: "Set Max", value: "set", kind: "primary"}]});
    if (what === "go" && settingsReady()) { const [x, y] = maxXY(S.settings); send(["M5", "G90", `G0 X${x} Y${y}`]); }
    if (what !== "set") return;
    // ask the plotter where the pen is now: what the page last heard may be a moment old
    let st = S.status;
    try { st = await api.status(); } catch (e) { /* use what we have */ }
    if (st && st.state && st.state !== "idle") return toast("Wait until the pen has stopped.", "err");
    const [hx, hy] = homeXY(S.settings), w = Math.floor(Math.abs(st ? st.x - hx : 0)), hh = Math.floor(Math.abs(st ? st.y - hy : 0));
    if (!st || w < 5 || hh < 5) return toast("The pen is at home, or level with it. Move it to the corner opposite home first.", "err");
    try {
      const r = await api.saveSettings({areaW: w, areaH: hh});
      if (r.rejected) return toast("Not accepted (out of range): " + r.rejected, "err");
      S.settings = r;
      S.paper.set({area: {w: r.areaW, h: r.areaH}, home: homeXY(r)});
      emit("settings");
      toast(`Drawing area is now ${w} x ${hh} mm`, "ok");
    } catch (e) { toast(e.message, "err"); }
  };
  $("homeBtn").onclick = () => send("G28");
  $("motorsOffBtn").onclick = () => send("M18");
  $("clearAlarmBtn").onclick = () => send("M999");
  $("gotoForm").addEventListener("submit", e => {
    e.preventDefault();
    if (!settingsReady()) return;
    const x = +$("gotoX").value, y = +$("gotoY").value, [hx, hy] = homeXY(S.settings);      // typed from home, like the position readout
    if (isFinite(x) && isFinite(y)) send(["G90", `G0 X${+(x + hx).toFixed(3)} Y${+(y + hy).toFixed(3)}`]);
  });
  $("tapMove").onchange = e => {
    S.paper.tapMode = e.target.checked;
    $("paperWrap").classList.toggle("tapmode", e.target.checked);
  };
  S.paper.onTap = (x, y) => { if (canJog()) send(["G90", `G0 X${x.toFixed(1)} Y${y.toFixed(1)}`]); };

  const ovr = $("ovr"), ang = $("ang");
  const sendOvr = debounce(() => send("M220 S" + ovr.value, true), 120);
  ovr.oninput = () => { $("ovrOut").textContent = ovr.value + "%"; sendOvr(); };
  let angTouched = 0;
  const sendAng = debounce(() => send("M280 S" + ang.value, true), 120);
  ang.oninput = () => { $("angOut").textContent = ang.value + "°"; angTouched = Date.now(); sendAng(); };
  const saveAngle = async key => {
    try {
      await api.saveSettings({[key]: ang.value});
      await loadSettings();
      toast(`Saved: pen ${key === "penUp" ? "up" : "down"} is ${ang.value} degrees from now on, also after a power cut`, "ok");
    } catch (e) { toast(e.message, "err"); }
  };
  $("angUp").onclick = () => saveAngle("penUp");
  $("angDown").onclick = () => saveAngle("penDown");
  // Pen load is kept as a number of degrees short of pen down, so it follows pen down when that is changed.
  $("angLoad").onclick = async () => {
    const st = S.settings, a = +ang.value, lo = Math.min(st.penUp, st.penDown), hi = Math.max(st.penUp, st.penDown), n = Math.round(Math.abs(st.penDown - a));
    if (!(a >= lo && a <= hi) || n < 1) return toast(`Pen load must lie between pen up (${st.penUp}°) and pen down (${st.penDown}°), and not be pen down itself.`, "err");
    try {
      await api.saveSettings({penLoad: Math.min(90, n)});
      await loadSettings();
      toast(`Saved: pen load is ${a} degrees, ${n} short of pen down, also after a power cut`, "ok");
    } catch (e) { toast(e.message, "err"); }
  };

  on("status", () => {
    const st = S.status, ok = canJog();
    for (const b of document.querySelectorAll("#p-control .jog, #p-control .btn")) b.disabled = !ok;
    $("clearAlarmBtn").disabled = !S.online;
    if (!st) return;
    $("clearAlarmBtn").hidden = !st.alarm;
    $("switchPills").hidden = !st.endstops;
    $("swX").classList.toggle("on", !!st.endstopX);
    $("swY").classList.toggle("on", !!st.endstopY);
    if ($("guideCorner").textContent !== cornerName(S.settings)) $("guideCorner").textContent = cornerName(S.settings);
    $("homeBtn").hidden = !st.endstops;      // without switches it would only repeat Set home here, under a name that sounds as if the pen will move
    $("homeNote").textContent = st.endstops
      ? "Find home drives to the limit switches and sets the origin exactly. Do it once after switching on."
      : `Home is the ${cornerName(S.settings)} corner of the drawing area (change it in Settings). Move the pen there, then press Set home.`;
    if (document.activeElement !== ovr) { ovr.value = clamp(st.override, 10, 200); $("ovrOut").textContent = Math.round(st.override) + "%"; }
    if (document.activeElement !== ang && Date.now() - angTouched > 1500) { ang.value = st.penAngle; $("angOut").textContent = Math.round(st.penAngle) + "°"; }
  });
}
