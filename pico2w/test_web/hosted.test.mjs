// The static site with no plotter behind it (as on GitHub Pages or Cloudflare Pages):
// it must fall back to demo mode and still be fully usable.
//   node test_web/hosted.test.mjs http://localhost:8177
import { createRequire } from "module";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const base = process.argv[2] || "http://localhost:8177";
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
async function until(pg, fn, arg, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await pg.evaluate(fn, arg)) return;
    if (Date.now() > end) throw new Error("timed out waiting for: " + fn);
    await new Promise(r => setTimeout(r, 80));
  }
}
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
page.on("console", m => { if (m.type() === "error" && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
await page.goto(base);
await until(page, () => /Demo/.test(document.getElementById("stateText").textContent));
check(/Demo mode/.test(await page.textContent("#bannerText")), "banner explains demo mode");
// jog in the pretend plotter
await page.click('#stepSeg [data-step="5"]');
await page.click('[aria-label^="Move right"]');
await until(page, () => document.getElementById("posX").textContent.trim() === "5.0");
check(true, "jogging works against the in-browser plotter");
// run a demo drawing end to end
await page.click("#tab-library");
await page.waitForSelector("#demos .tile");
await page.locator('#demos .tile:has-text("Smiley") button.open').first().click();      // by name: the Maker Lab Kids drawings come first now
await until(page, () => window.__S.doc && window.__S.plan);
const total = await page.evaluate(() => window.__S.plan.lines.length);
// no plotter connected: the button above the paper previews, line by line with the G-code showing
check(await page.evaluate(() => document.getElementById("goLabel").textContent === "Preview" && !document.getElementById("goBtn").disabled && document.getElementById("followBody").hidden), "demo mode: the button above the paper says Preview and the G-code view starts folded");
await page.click("#goBtn");
await until(page, () => !document.getElementById("followBody").hidden && document.getElementById("followState").textContent === "Playing" && !/^Line 1 of/.test(document.getElementById("followCount").textContent));
check(await page.evaluate(() => !window.__S.status.job.active && document.querySelectorAll("#followList li").length > 2), "demo mode: Preview opens the G-code view and plays through it without starting a job");
await page.click("#followPlay");
await page.click("#startBtn");
if (await page.locator("#dlg[open]").count()) await page.click("#dlgBtns .primary");
// the smiley has two pens: one pen-change pause
await page.waitForSelector("#resumeBtn:not([hidden]):not([disabled])", { timeout: 60000 });
check(/Fit the .* pen/.test(await page.textContent("#jobMsg")), "pen-change pause in demo mode");
await page.click("#resumeBtn");
await until(page, () => document.getElementById("jobBar").hidden && /^(Ready|Demo)$/.test(document.getElementById("stateText").textContent), null, 120000);
const st = await page.evaluate(() => window.__S.status);
check(st.job.done === total && st.job.errors === 0, "demo drawing ran to the end: " + st.job.done + "/" + total);
// settings persist in the browser in demo mode
await page.click("#tab-settings");
await page.fill("#set-paper input >> nth=0", "100");
await page.click("#set-paper .btn.primary");
await until(page, () => window.__S.settings.areaW === 100);
await page.reload();
await until(page, () => /Demo/.test(document.getElementById("stateText").textContent));
await until(page, () => window.__S.settings.areaW === 100);
check(true, "demo settings are remembered across a reload");
check(errors.length === 0, "no JavaScript or security-policy errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(fails ? fails + " of " + count + " FAILED" : "all " + count + " hosted-mode checks passed");
process.exit(fails ? 1 : 0);
