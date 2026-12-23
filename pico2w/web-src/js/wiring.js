// The Wiring screen follows the plotter's "wiring" setting: 1 = the Pico upright (X GP6-9, left Y GP10-13, right Y GP18-21),
// 0 = the earlier wiring (X GP18-21, right Y GP10-13, left Y GP6-9). The page holds both drawings and tables; this shows the
// one that matches, and gives the lights' tips the same pins. A plotter whose firmware has no such setting is on the earlier one.
import {$, on} from "./util.js";
import {S} from "./app.js";

// the lowest pin of each board's four (IN4; IN3, IN2, IN1 follow upward): [X, right Y, left Y]
const BASE = {0: [18, 10, 6], 1: [6, 18, 10]};
const NAME = {0: "earlier", 1: "upright"};

export function wiringOf(settings) { return settings && "wiring" in settings ? (+settings.wiring === 1 ? 1 : 0) : 0; }

function show() {
  const w = wiringOf(S.settings);
  for (const el of document.querySelectorAll(".wset")) el.hidden = +el.dataset.wiring !== w;
  const pic = document.querySelector(`.wset[data-wiring="${w}"] .wiringpic`);
  if (pic && $("wiringFull")) $("wiringFull").href = pic.getAttribute("href");
  const which = $("wiringWhich");
  if (which) which.querySelector("b").textContent = NAME[w];
  const [x, yr, yl] = BASE[w];
  "ABCD".split("").forEach((letter, k) => {
    const set = (id, pins) => { const tip = $(id) && $(id).closest(".ledone"); if (tip) tip.dataset.tip = tip.dataset.tip.replace(/\(Pico pin [^)]*\)/, `(Pico pin ${pins})`); };
    set("ledX" + letter, "GP" + (x + k));
    set("ledY" + letter, `GP${yr + k} for the right one, GP${yl + k} for the left`);
  });
}

export function initWiring() {
  on("settings", show);
  show();
}
