// Phones: the header scrolls away, Stop does not. Against the simulator:   node test_web/strip.test.mjs http://localhost:8176
// RULE (owner, 2026-12-23): while the machine moves, Stop is always visible, wherever the page is scrolled to.
import { createRequire } from "module";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const base = process.argv[2] || "http://localhost:8176";
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.route(/playground\.axidesigns\.com|workers\.dev/, r => r.abort());
const errors = [];
page.on("pageerror", e => errors.push(e.message));
await page.goto(base, { waitUntil: "load" });
const until = async (fn, arg, ms = 8000) => { const end = Date.now() + ms; for (;;) { if (await page.evaluate(fn, arg)) return true; if (Date.now() > end) return false; await page.waitForTimeout(60); } };
await until(() => window.__S && window.__S.online && window.__S.status && window.__S.status.state === "idle");
const info = () => page.evaluate(() => {
  const vis = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none" || r.width < 20) return false;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && (hit === el || el.contains(hit)); };
  const s = document.getElementById("strip"), w = document.getElementById("paperWrap"), wr = w.getBoundingClientRect(), stop = document.getElementById("stopBtnStrip");
  return { strip: s.classList.contains("on"), frac: s.getBoundingClientRect().height / innerHeight, mini: w.classList.contains("mini"), paperTop: wr.top, paperH: wr.height, paperW: wr.width,
    stopHeader: vis(document.getElementById("stopBtn")), stopStrip: vis(stop), help: vis(document.getElementById("stripHelp")), pulse: getComputedStyle(stop).animationName,
    leds: getComputedStyle(document.getElementById("leds")).display, moving: document.body.classList.contains("moving"), max: document.documentElement.scrollHeight - innerHeight };
});
const at = async y => { await page.evaluate(v => scrollTo(0, v), y); await page.waitForTimeout(350); return info(); };

let i = await at(0);
check(i.stopHeader && !i.strip && !i.mini, "at the top of the page the header has Stop and there is no strip");
check(i.leds === "none", "the plotter's lights are not shown on a phone while nothing moves");
i = await at(60);
check(i.strip && i.stopStrip && i.help && !i.stopHeader && !i.mini && i.frac < 0.1, "the header scrolls away and a slim strip brings Stop and Help along (" + (i.frac * 100).toFixed(1) + "% of the screen)");
i = await at(i.max);
check(i.mini && i.stopStrip && i.paperTop === 0 && i.paperH > 100 && i.frac <= 0.25, "further down the paper shrinks into the strip, which takes at most a quarter of the screen (" + (i.frac * 100).toFixed(1) + "%)");
check(i.pulse === "none", "Stop rests while nothing moves");

await page.evaluate(() => window.__api.gcode(["G0 X60 Y60", "G0 X0 Y0", "G0 X60 Y60", "G0 X0 Y0", "G0 X60 Y60", "G0 X0 Y0"]));
check(await until(() => document.body.classList.contains("moving")), "a move starts");
i = await info();
check(i.leds !== "none", "the lights show while the machine moves");
let seen = 0, tried = 0;
for (const frac of [0, 0.02, 0.1, 0.3, 0.6, 1]) {
  i = await at(Math.round((await info()).max * frac));
  if (!i.moving) break;
  tried++;
  if ((i.stopHeader || i.stopStrip) && i.pulse === "stoppulse") seen++;
}
check(tried >= 4 && seen === tried, `while it moves a pulsing Stop is on screen at every scroll position tried (${seen} of ${tried})`);
await at(400);
await page.click("#stopBtnStrip");
check(await until(() => window.__S.status.state === "idle" || window.__S.status.state === "alarm"), "the strip's Stop stops the machine");
await page.evaluate(() => window.__api.gcode(["$X", "G0 X0 Y0"]).catch(() => 0));
await until(() => window.__S.status.state === "idle");
await page.click("#stripTop");
check(await until(() => scrollY === 0 && !document.getElementById("strip").classList.contains("on")), "the arrow goes back to the top, where the header is");

// the long page of every other screen: no paper, so the strip stays slim, under it the bar of screens
await at(60);
await page.click("#stripHelp");
check(await until(() => document.body.classList.contains("more")), "the strip's Help opens the other screens");
i = await at(1500);
check(i.strip && i.stopStrip && !i.mini && i.frac < 0.1, "there the strip stays slim, with Stop");
check(await page.evaluate(() => { const t = document.querySelector(".tabs").getBoundingClientRect(), s = document.getElementById("strip").getBoundingClientRect(); return Math.abs(t.top - s.bottom) < 3; }), "and the bar of screens sits right under it");
check(errors.length === 0, "no script errors: " + errors.join("; "));
await b.close();
console.log(fails ? `${fails} of ${count} FAILED` : `all ${count} strip checks passed`);
process.exit(fails ? 1 : 0);
