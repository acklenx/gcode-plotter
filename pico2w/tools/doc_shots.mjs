// The pictures used in the README and the guide.
//   PW_REQUIRE=<a package.json next to playwright> node tools/doc_shots.mjs <base url> <out dir>
import { createRequire } from "module";
import path from "path";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const [base, out] = process.argv.slice(2);
const browser = await chromium.launch();
const wait = ms => new Promise(r => setTimeout(r, ms));
async function open(vp, phone) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: phone ? 2 : 1, isMobile: !!phone, hasTouch: !!phone });
  const page = await ctx.newPage();
  page.on("pageerror", e => console.log("page error:", String(e)));
  await page.goto(base); await wait(1200);
  await page.evaluate(() => window.__clear());
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(out, name + ".png") });
const text = async (page, words, more) => {
  await page.click('#toolGrid [data-id="text"]'); await page.fill("#toolForm textarea", words); await wait(350);
  if (more) await more();
  await page.click("#toolNew"); await wait(250);
};
const place = (page, want) => page.evaluate(want => {
  const S = window.__S;
  S.items.forEach((d, i) => { if (want[i]) d.place.fix = { k: 1, cx: want[i][1], cy: want[i][2] }; }); window.__replan();
  S.items.forEach((d, i) => { if (want[i]) d.place.fix.k = want[i][0] / S.plan.boxes[d.id].w; }); window.__replan();
}, want);

// ---------- desktop ----------
let page = await open({ width: 1440, height: 900 });
await page.click("#tab-control"); await wait(400); await shot(page, "move");

await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool"); await wait(600);
// a sketch, drawn on the paper with the mouse
const box = await page.locator("#paper").boundingBox();
const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
const stroke = async pts => { await page.mouse.move(...at(...pts[0])); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...at(...p), { steps: 5 }); await page.mouse.up(); await wait(150); };
const wave = (y, a, n = 24) => Array.from({ length: n + 1 }, (_, i) => [0.36 + 0.28 * i / n, y + a * Math.sin(i / n * Math.PI * 4)]);
await page.click('#toolGrid [data-id="sketch"]'); await wait(200);
await stroke(wave(0.30, 0.05)); await stroke(wave(0.42, 0.04)); await stroke(wave(0.54, 0.03));
await stroke(Array.from({ length: 41 }, (_, i) => [0.5 + 0.09 * Math.cos(i / 40 * Math.PI * 2), 0.76 + 0.1 * Math.sin(i / 40 * Math.PI * 2)]));
await wait(300); await shot(page, "draw-sketch");

await page.evaluate(() => window.__clear()); await wait(300);
await text(page, "Hello");
await text(page, "big wide world");
await text(page, "!");
await place(page, [[30, 22, 64], [44, 50, 36], [5, 30, 50]]);
await page.locator(".lthumb").nth(1).click(); await wait(4500);      // let the pop-up messages go
await shot(page, "draw-text");
await page.locator(".lthumb").nth(0).click(); await page.locator(".lthumb").nth(2).click({ modifiers: ["Shift"] });
await page.click("#lyArrange"); await wait(300);
await page.hover("#arrCount"); await wait(300); await shot(page, "arrange");
await page.hover('#arrAlign [data-al="left"]'); await wait(500); await shot(page, "arrange-trying");
await page.hover("#arrCount"); await wait(300); await page.click("#arrClose");

await page.evaluate(() => window.__clear()); await wait(300);
await page.click('#toolGrid [data-id="spirograph"]').catch(() => page.locator("#toolGrid .tool").nth(4).click()); await wait(700);
await shot(page, "draw-pattern");

await page.evaluate(() => window.__clear()); await wait(200);
await page.click("#tab-library"); await page.waitForSelector("#demos .tile"); await wait(900); await shot(page, "library");
const names = await page.locator("#demos .tile").allTextContents();
const pick = Math.max(0, names.findIndex(n => /rocket/i.test(n)));
await page.locator("#demos .tile button.open").nth(pick).click(); await wait(1200);
await page.click("#tab-draw"); await wait(600); await shot(page, "upload");

// the line-by-line view, part way through
await page.click("#followToggle").catch(() => {}); await wait(300);
await page.evaluate(() => { const s = document.getElementById("followScrub"); s.value = Math.round(+s.max * 0.55); s.dispatchEvent(new Event("input", { bubbles: true })); });
await wait(600); await shot(page, "follow");
// a real run on the plotter (or the simulator): the lights and the progress bar
if (await page.isEnabled("#goBtn")) {
  await page.click("#goBtn"); await wait(500);
  const yes = page.locator("#dlgBtns .btn.primary"); if (await yes.isVisible().catch(() => false)) await yes.click();
  await wait(2500); await shot(page, "drawing");
  await page.click("#cancelBtn").catch(() => {}); await wait(600);
  const ok = page.locator("#dlgBtns .btn.danger, #dlgBtns .btn.primary").first(); if (await ok.isVisible().catch(() => false)) await ok.click();
  await wait(1500);
}
await page.click("#tab-console"); await wait(500); await shot(page, "console");
await page.click("#tab-settings"); await wait(500); await shot(page, "settings");
await page.click("#helpBtn"); await wait(400); await shot(page, "help");
await page.click('#dlgBtns button:has-text("About")'); await wait(400); await shot(page, "about");
await page.context().close();

// ---------- phone ----------
page = await open({ width: 390, height: 844 }, true);
await page.click("#tab-control"); await wait(400); await shot(page, "phone-move");
await page.click("#tab-create"); await page.waitForSelector("#toolGrid .tool"); await wait(500);
await page.click('#toolGrid [data-id="text"]'); await page.fill("#toolForm textarea", "Hi there"); await wait(600);
await page.evaluate(() => window.scrollTo(0, 0)); await wait(200); await shot(page, "phone-draw");
await page.click("#tab-library"); await page.waitForSelector("#demos .tile"); await wait(900); await shot(page, "phone-library");
await page.click("#tab-settings"); await wait(400); await shot(page, "phone-settings");
await browser.close();
console.log("pictures written to " + out);
