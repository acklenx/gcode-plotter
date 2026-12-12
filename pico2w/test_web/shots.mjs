// Screenshots of the app on desktop and phone.
//   node test_web/shots.mjs <base url> <out dir> [tab ...]
import { createRequire } from "module";
import path from "path";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
// Wait for a condition without eval (the page's CSP forbids it, so waitForFunction cannot be used).
async function until(pg, fn, arg, opts) {
  const end = Date.now() + ((opts && opts.timeout) || 15000);
  for (;;) {
    if (await pg.evaluate(fn, arg)) return;
    if (Date.now() > end) throw new Error("timed out waiting for: " + fn);
    await new Promise(r => setTimeout(r, 60));
  }
}
const [base, out, ...tabs] = process.argv.slice(2);
const browser = await chromium.launch();
const errors = [];
for (const [name, vp, scale] of [["desktop", { width: 1440, height: 900 }, 1], ["phone", { width: 390, height: 844 }, 2]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: scale, isMobile: name === "phone", hasTouch: name === "phone" });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push(name + ": " + e));
  page.on("console", m => { if (m.type() === "error") errors.push(name + ": " + m.text()); });
  await page.goto(base);
  await until(page, () => /Ready|Demo/.test(document.getElementById("stateText").textContent), null, { timeout: 8000 }).catch(() => {});
  for (const tab of tabs.length ? tabs : ["control"]) {
    await page.click("#tab-" + tab);
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(out, `${tab}-${name}.png`), fullPage: false });
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? "ERRORS:\n" + errors.join("\n") : "no console errors");
