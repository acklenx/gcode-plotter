// Console screen: a G-code terminal with the plotter's replies, a snippet
// library (your own saved commands), and a cheat sheet of every command.
import {$, h, icon, on, prefs, toast, dialog, download, promptBox} from "./util.js";
import {S} from "./app.js";
import {api} from "./api.js";
import {gline, gblock} from "./gview.js";
import {homeXY} from "./geom.js";

// [command, arguments, what it does, example]
export const CHEATS = [
  ["Moving", [
    ["G0", "X Y", "Move quickly with the pen as it is", "G0 X20 Y10"],
    ["G1", "X Y F", "Draw a straight line. F is the speed in mm per minute", "G1 X40 Y10 F300"],
    ["G2", "X Y I J  or  R", "Clockwise arc to X Y. I J is the centre measured from the start, or give a radius R", "G2 X30 Y20 I10 J0"],
    ["G3", "X Y I J  or  R", "Anticlockwise arc", "G3 X10 Y20 R10"],
    ["G4", "P or S", "Wait. P is milliseconds, S is seconds", "G4 S2"],
    ["G90", "", "Positions are measured from the drawing area's bottom-left corner (the default)", "G90"],
    ["G91", "", "Positions are measured from where the pen is now", "G91"],
    ["G20", "", "Use inches for the commands that follow", "G20"],
    ["G21", "", "Use millimetres (the default)", "G21"]]],
  ["Pen", [
    ["M3", "S", "Pen down. S sets the servo angle for this stroke only", "M3 S85"],
    ["M5", "", "Pen up", "M5"],
    ["M280", "S", "Move the pen servo straight to an angle, to try a height", "M280 S70"],
    ["M281", "U D L", "Set the pen-up and pen-down angles, and L, how many degrees short of pen down the pen load position is. Follow with M500 to keep them", "M281 U60 D80 L6"],
    ["M282", "", "Pen load: lower the pen holder to just short of pen down, to clamp a pen resting on a card", "M282"]]],
  ["Home and position", [
    ["G28", "X Y", "Find home with the limit switches. Without switches it sets home where the pen is", "G28"],
    ["G92", "X Y", "Call the current position X Y, without moving. Plain G92 means 0, 0", "G92 X0 Y0"],
    ["M114", "", "Report the position and pen state", "M114"],
    ["?", "", "One-line status", "?"],
    ["M119", "", "Report the limit switches", "M119"],
    ["M211", "S", "Soft limits: S1 refuses moves outside the drawing area, S0 allows them", "M211 S1"],
    ["M999", "", "Clear an alarm after a limit switch was hit", "M999"]]],
  ["Speed", [
    ["M220", "S", "Speed override as a percentage. Acts at once, even while drawing", "M220 S50"],
    ["M203", "S", "Top speed in mm per second", "M203 S8"],
    ["M204", "S", "Acceleration in mm per second squared", "M204 S15"],
    ["M205", "S", "Starting speed in mm per second", "M205 S2.5"]]],
  ["Keeping settings", [
    ["M500", "", "Save the current settings to the plotter so they survive a power cut", "M500"],
    ["M501", "", "Load the saved settings again", "M501"],
    ["M502", "", "Go back to the factory settings (not kept until M500)", "M502"],
    ["M503", "", "Report the settings", "M503"],
    ["M92", "X Y", "Steps per millimetre for each axis", "M92 X101.2 Y99.5"]]],
  ["Machine", [
    ["M17", "", "Switch the motors on (they hold position)", "M17"],
    ["M18", "", "Switch the motors off", "M18"],
    ["M112", "", "Emergency stop: acts at once, even in the middle of a move", "M112"],
    ["M115", "", "Report the firmware name and version", "M115"],
    ["M117", "text", "Show a message at the top of this page", "M117 Hello"],
    ["M552", "", "Report the Wi-Fi name and address", "M552"]]],
  ["In a drawing file", [
    ["M0", "text", "Pause and show the text until Continue is pressed", "M0 Fit the red pen."],
    ["; note", "", "Everything after a semicolon is ignored", "G0 X10 ; go to the start"],
    ["( note )", "", "Text in brackets is ignored too", "(outline) G1 X20"],
    ["N10", "", "Line numbers at the start of a line are skipped", "N10 G0 X5"]]],
];
export const REFERENCE = CHEATS.flatMap(g => g[1]);

// Home is a corner chosen in Settings, and X0 Y0 is always the bottom left: so anything that names home is written for this plotter's corner.
const homeWord = () => { const [x, y] = S.settings ? homeXY(S.settings) : [0, 0]; return `X${+x.toFixed(2)} Y${+y.toFixed(2)}`; };
const recipes = () => [
  ["Draw a 20 mm square from here", "G91\nM3\nG1 X20 F300\nG1 Y20\nG1 X-20\nG1 Y-20\nM5\nG90"],
  ["Draw a 20 mm circle from here", "G91\nM3\nG2 X0 Y0 I10 J0 F300\nM5\nG90"],
  ["Change the pen-down height and keep it", "M281 D85\nM500"],
  ["Try a pen height without keeping it", "M280 S85"],
  ["Slow a running drawing to half speed", "M220 S50"],
  ["Back to normal speed", "M220 S100"],
  ["Set home where the pen is", "G92 " + homeWord()],
  ["Lift the pen and go home", "M5\nG90\nG0 " + homeWord()],
  ["Correct the scale after measuring, and keep it", "M92 X101.5 Y99.2\nM500"],
  ["A complete tiny drawing file", "G90\nM5\nG0 X10 Y10\nM3\nG1 X30 Y10 F400\nG1 X30 Y30\nG1 X10 Y10\nM5\nG0 " + homeWord()],
];
const starter = () => [
  {name: "Square 20 mm", code: recipes()[0][1]},
  {name: "Circle 20 mm", code: recipes()[1][1]},
  {name: "Pen tap test", code: "M3\nG4 P400\nM5\nG4 P400\nM3\nG4 P400\nM5"},
  {name: "Go home", code: recipes()[7][1]},
  {name: "Half speed", code: "M220 S50"},
  {name: "Full speed", code: "M220 S100"},
];
const QUICK = [["Where am I?", "M114"], ["Pen up", "M5"], ["Pen down", "M3"], ["Set or find home", "G28"], ["Switches", "M119"], ["Settings", "M503"], ["Keep settings", "M500"], ["Motors off", "M18"], ["Wi-Fi", "M552"]];

let lastSeq = 0, fetching = false, history = prefs.get("history", []), hpos = -1;
const loadSnippets = () => prefs.get("snippets", prefs.get("macros", null) || starter());
const saveSnippets = list => { prefs.set("snippets", list); renderSnippets(); };

function addLine(cls, text, src) {
  const log = $("log"), stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
  log.append(h("div", {class: cls}, src ? h("span", {class: "src", text: src + " "}) : null, text));
  while (log.childElementCount > 400) log.firstChild.remove();
  if (stick) log.scrollTop = log.scrollHeight;
}

async function pullLog() {
  if (fetching || !S.status || S.status.logSeq === lastSeq) return;
  if (S.status.logSeq < lastSeq) lastSeq = 0;                 // the plotter restarted
  fetching = true;
  try {
    const r = await api.log(lastSeq);
    for (const e of r.entries) {
      addLine("tx", ["› ", gline(e.line)], e.src === "web" ? "" : e.src);
      addLine(e.reply.startsWith("ERR") ? "er" : "rx", "  " + e.reply);
    }
    lastSeq = r.seq;
  } catch (e) { /* next poll */ }
  fetching = false;
}

export async function run(code) {
  const lines = code.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return;
  try { await api.gcode(lines); }
  catch (e) { addLine("tx", "› " + lines.join(" / ")); addLine("er", "  " + e.message); toast(e.message, "err"); }
}

const toConsole = code => { $("cmd").value = code.split("\n")[0]; if (code.includes("\n")) toast("Only the first line fits the box: use Run, or save it as a snippet"); $("cmd").focus(); };

// ---------- snippets ----------
async function editSnippet(index, preset) {
  const list = loadSnippets(), cur = index >= 0 ? list[index] : (preset || {name: "", code: ""});
  const name = h("input", {type: "text", "aria-label": "Snippet name", placeholder: "Name", maxlength: 28, value: cur.name});
  const code = h("textarea", {rows: 7, class: "mono", "aria-label": "G-code, one command per line", placeholder: "G0 X10 Y10", spellcheck: "false"});
  code.value = cur.code;
  const buttons = [{label: "Cancel", value: null, kind: "ghost"}];
  if (index >= 0) buttons.push({label: "Delete", value: "delete", kind: "danger"});
  buttons.push({label: "Save", value: "save", kind: "primary"});
  const r = await dialog({title: index >= 0 ? "Edit snippet" : "New snippet", body: [h("p", {text: "A name, and the G-code to send: one command per line."}), name, code], buttons});
  if (r === "delete") { list.splice(index, 1); saveSnippets(list); toast("Snippet deleted"); return; }
  if (r !== "save" || !name.value.trim() || !code.value.trim()) return;
  const item = {name: name.value.trim(), code: code.value.trim()};
  if (index >= 0) list[index] = item; else list.push(item);
  saveSnippets(list);
  toast("Snippet saved on this device", "ok");
}

function renderSnippets() {
  const list = loadSnippets();
  $("macros").replaceChildren(...list.map((m, i) => h("span", {class: "chipgroup"},
    h("button", {type: "button", class: "chipbtn", title: m.code, onclick: () => run(m.code)}, m.name),
    h("button", {type: "button", class: "chipbtn chipdel", "aria-label": "Edit " + m.name, onclick: () => editSnippet(i)}, icon("pen")))));
  if (!list.length) $("macros").append(h("span", {class: "empty", text: "No snippets yet."}));
}

// ---------- cheat sheet ----------
function renderCheats(filter) {
  const f = (filter || "").trim().toLowerCase(), kids = [];
  if (!f || recipes().some(r => r.join(" ").toLowerCase().includes(f))) {
    const rows = recipes().filter(r => !f || r.join(" ").toLowerCase().includes(f));
    kids.push(h("section", {class: "cheat recipes"}, h("h3", {text: "How do I…"}), ...rows.map(([title, code]) =>
      h("div", {class: "recipe"}, h("b", {text: title}), h("pre", {class: "mono"}, gblock(code)),
        h("div", {class: "recipebtns"},
          h("button", {type: "button", class: "btn small", onclick: () => run(code)}, "Run"),
          h("button", {type: "button", class: "btn small ghost", onclick: () => toConsole(code)}, "To console"),
          h("button", {type: "button", class: "btn small ghost", onclick: () => editSnippet(-1, {name: title.slice(0, 28), code})}, "Save as snippet"))))));
  }
  for (const [group, rows] of CHEATS) {
    const hit = rows.filter(r => !f || (group + " " + r.join(" ")).toLowerCase().includes(f));
    if (!hit.length) continue;
    kids.push(h("section", {class: "cheat"}, h("h3", {text: group}), ...hit.map(([code, args, text, ex]) =>
      h("button", {type: "button", class: "refrow", onclick: () => { $("cmd").value = ex; $("cmd").focus(); }},
        h("code", {text: code + (args ? " " + args : "")}), h("span", {text}), h("em", {}, "e.g. ", gline(ex))))));
  }
  $("ref").replaceChildren(...kids);
  if (!kids.length) $("ref").append(h("span", {class: "empty", text: "Nothing matches."}));
}

// A clean one-page version for paper: built on demand, shown only when printing.
function printCheats() {
  const area = $("printArea");
  area.replaceChildren(
    h("h1", {text: "Pen plotter G-code cheat sheet"}),
    h("div", {class: "pcols"},
      ...CHEATS.map(([group, rows]) => h("section", {}, h("h2", {text: group}),
        h("table", {}, ...rows.map(([code, args, text]) => h("tr", {}, h("td", {class: "pc", text: code + (args ? " " + args : "")}), h("td", {text})))))),
      h("section", {}, h("h2", {text: "How do I…"}), ...recipes().map(([title, code]) => h("div", {class: "prec"}, h("b", {text: title}), h("pre", {text: code}))))),
    h("p", {class: "pfoot", text: "Speeds: F is mm per minute, M203 is mm per second. Angles are servo degrees. Settings changed by a command are forgotten at power-off unless you send M500."}));
  document.documentElement.classList.add("printing");
  const done = () => { document.documentElement.classList.remove("printing"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 60000);
}

export function initConsole() {
  const cmd = $("cmd");
  $("cmdForm").addEventListener("submit", e => {
    e.preventDefault();
    const v = cmd.value.trim();
    if (!v) return;
    history = [v, ...history.filter(x => x !== v)].slice(0, 40);
    prefs.set("history", history);
    hpos = -1;
    cmd.value = "";
    run(v);
  });
  cmd.addEventListener("keydown", e => {
    if (e.key === "ArrowUp" && hpos < history.length - 1) { e.preventDefault(); cmd.value = history[++hpos]; }
    else if (e.key === "ArrowDown") { e.preventDefault(); hpos = Math.max(-1, hpos - 1); cmd.value = hpos < 0 ? "" : history[hpos]; }
  });
  $("logClear").onclick = () => $("log").replaceChildren();
  $("cmdKeep").onclick = async () => {
    const code = cmd.value.trim() || history[0] || "";
    if (!code) return toast("Type a command first, then keep it as a snippet.");
    const name = await promptBox("Keep as a snippet", "Name for: " + code, code.slice(0, 28));
    if (!name) return;
    const list = loadSnippets();
    list.push({name, code});
    saveSnippets(list);
    toast("Snippet saved on this device", "ok");
  };
  $("quick").replaceChildren(...QUICK.map(([name, code]) => h("button", {type: "button", class: "chipbtn", title: code, onclick: () => run(code)}, name)));
  $("macroAdd").onclick = () => editSnippet(-1);
  $("snipExport").onclick = () => download("plotter-snippets.json", JSON.stringify(loadSnippets(), null, 2), "application/json");
  $("snipImport").onclick = () => $("snipFile").click();
  $("snipFile").onchange = async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const add = JSON.parse(await f.text()).filter(x => x && typeof x.name === "string" && typeof x.code === "string").map(x => ({name: x.name.slice(0, 28), code: x.code}));
      if (!add.length) throw new Error("no snippets in that file");
      const list = loadSnippets();
      for (const s of add) if (!list.some(x => x.name === s.name && x.code === s.code)) list.push(s);
      saveSnippets(list);
      toast(add.length + " snippets imported", "ok");
    } catch (err) { toast("Could not import: " + err.message, "err"); }
  };
  $("refSearch").addEventListener("input", e => renderCheats(e.target.value));
  $("cheatPrint").onclick = printCheats;
  renderSnippets();
  renderCheats("");
  // the ready-made commands that name home follow the home corner
  on("settings", () => { renderSnippets(); renderCheats($("refSearch").value); });
  addLine("src", "Replies from the plotter appear here.");
  on("status", pullLog);
}
