// Help and About, opened from the top bar on every screen.
import {$, h, dialog, emit} from "./util.js";
import {S} from "./app.js";
import {conn, api} from "./api.js";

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
    h("p", {text: conn.mode === "demo" ? "Demo mode: no plotter connected." : `Firmware ${st.version || "?"} · connected by ${conn.label || "-"}`}),
    ...(api.linkInfo() ? [h("p", {text: "Bluetooth: " + api.linkInfo()})] : []),
    h("p", {}, ...src),
    h("p", {}, "The plotter's mechanical design is by Yamaneko Village: ", ext(DESIGN_URL, "how to build it"), "."),
    h("p", {}, "Lettering styles are Hershey fonts and open-licensed typefaces: ", h("a", {href: "letters/LICENSES.txt", target: "_blank", rel: "noopener", text: "licences"}), "."),
  ];
}

export async function showHelp() {
  const buttons = [{label: "About", value: "about"}, {label: "Close", value: null, kind: "primary"}];
  if (await dialog({title: "Help", body: helpBody(), buttons}) === "about") showAbout();
}
export const showAbout = () => dialog({title: "About Pen Plotter", body: aboutBody(), buttons: [{label: "Close", value: null, kind: "primary"}]});

export function initHelp() {
  // on a phone the question mark opens the page with every other screen on it; Help itself is a button there
  $("helpBtn").onclick = () => { if (matchMedia("(max-width:979px)").matches) emit("more-toggle"); else showHelp(); };
  $("moreHelp").onclick = showHelp;
  $("assemblyLink").href = ASSEMBLY_URL;
  $("aboutBtn").onclick = showAbout;
  const g = $("githubLink");
  if (REPO_URL) { g.href = REPO_URL; g.hidden = false; }
}
