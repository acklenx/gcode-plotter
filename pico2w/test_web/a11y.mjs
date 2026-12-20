// Accessibility scan (axe-core) of every tab, in dark and light themes, phone and desktop.
//   node test_web/a11y.mjs http://localhost:8176
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const here = path.dirname(new URL(import.meta.url).pathname);
const axeSrc = fs.readFileSync(path.join(here, "..", "node_modules", "axe-core", "axe.min.js"), "utf8");
const base = process.argv[2] || "http://localhost:8176";
const browser = await chromium.launch();
let total = 0;
for (const [name, vp] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1440, height: 900 }]]) {
  // bypassCSP only so the scanner itself can be injected; the app is unchanged
  const ctx = await browser.newContext({ viewport: vp, bypassCSP: true });
  await ctx.route("https://playground.axidesigns.com/**", r => r.abort());
  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForTimeout(900);
  await page.addScriptTag({ content: axeSrc });
  for (const theme of ["dark", "light"]) {
    // on a phone the screens are reached through the question mark: Draw, the one page with every other screen, and Upload once a file is open
    const isPhone = name === "phone";
    if (isPhone && !(await page.evaluate(() => document.body.classList.contains("more")))) await page.click("#helpBtn");
    await page.click("#tab-settings");
    await page.click("#themeSeg [data-theme=" + theme + "]");
    for (const tab of isPhone ? ["create", "more", "draw"] : ["control", "draw", "create", "console", "library", "settings", "wiring"]) {
      if (tab === "more") await page.click("#helpBtn");
      else await page.click("#tab-" + tab);      // (on a phone the bar is showing at this point: Upload is the last part of the one page)
      if (tab === "draw" && !(await page.isVisible("#docArea"))) {
        await page.setInputFiles("#file", path.join(here, "colors.svg"));
        await page.waitForSelector("#docArea:not([hidden])");
      }
      if (tab === "draw") {       // scan the follow-along view opened, on a line with several words
        if (await page.getAttribute("#followToggle", "aria-expanded") === "false") await page.click("#followToggle");
        for (let i = 0; i < 5; i++) await page.click("#followNext");
      }
      if (tab === "settings" || tab === "more") for (const d of await page.$$("#settingsForm details:not([open]) summary")) await d.click();
      await page.waitForTimeout(350);
      const r = await page.evaluate(async () => {
        const res = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] });
        return res.violations.map(v => ({
          id: v.id, impact: v.impact, n: v.nodes.length, ex: v.nodes[0].target.join(" "),
          why: (v.nodes[0].failureSummary || "").split("\n").slice(1, 2).join(" ").trim().slice(0, 140),
        }));
      });
      total += r.length;
      for (const v of r) console.log(name + "/" + theme + "/" + tab + ": " + v.id + " [" + v.impact + "] x" + v.n + "  " + v.ex + "  " + v.why);
    }
  }
  await ctx.close();
}
await browser.close();
console.log(total ? total + " accessibility findings" : "no accessibility findings on any tab");
process.exit(total ? 1 : 0);
