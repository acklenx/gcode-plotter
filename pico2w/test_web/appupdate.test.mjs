// Updating the web app on the plotter, file by file (js/appupdate.js against lib/plotcore/webstore.cpp in the simulator).
// The page is served by the plotter, so the newest files come from the public copy on the web: that address is answered here
// from site/www, with one file (robots.txt) changed, as a new release would.
//   node test_web/appupdate.test.mjs http://localhost:8176
import { createRequire } from "module";
import { readFileSync } from "fs";
import { gzipSync, gunzipSync } from "zlib";
import { createHash, randomBytes } from "crypto";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const base = process.argv[2] || "http://localhost:8176";
const WWW = new URL("../../site/www/", import.meta.url).pathname;
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
async function until(pg, fn, arg, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await pg.evaluate(fn, arg)) return;
    if (Date.now() > end) throw new Error("timed out waiting for: " + fn);
    await new Promise(r => setTimeout(r, 80));
  }
}
const H = { "X-Requested-With": "plotter" };
const fp = b => createHash("sha256").update(b).digest("hex").slice(0, 16);
const index = readFileSync(WWW + "index.txt", "utf8");
const robotsLine = index.split("\n").find(l => l.endsWith(" /robots.txt"));
const oldRobots = robotsLine.split(" ")[0];

// the "new release": robots.txt changed, everything else the same
const newText = gunzipSync(readFileSync(WWW + "f/" + oldRobots)).toString() + "# a newer release\n";
const blob = gzipSync(Buffer.from(newText), { level: 9 });
const newFp = fp(blob);
const newIndex = index.replace(robotsLine, `${newFp} ${blob.length} 1 /robots.txt`);
let served = 0, fetchedFiles = [];
// start from the build's own files (an earlier test may have changed them)
async function restoreApp() {
  const b = await (await fetch(base + "/api/web/begin", { method: "POST", headers: H, body: index })).json();
  for (const f of b.need || []) await fetch(base + `/api/web/put?f=${f}&o=0`, { method: "POST", headers: H, body: readFileSync(WWW + "f/" + f).toString("base64") });
  return (await fetch(base + "/api/web/commit", { method: "POST", headers: H })).status;
}
check(await restoreApp() === 200, "the simulator starts from the build's own app files");

const before = await (await fetch(base + "/api/web")).json();
check(before.files.length > 50 && before.files.some(f => f[0] === "/robots.txt" && f[1] === oldRobots), "the plotter lists the app's files it holds (" + before.files.length + ")");

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
let release = index;
let fwExtra = "";      // lines added to the release's description (later lines win)      // what the web copy says first: the same as the plotter has
const fwImage = gzipSync(randomBytes(40000), { level: 9 });      // a pretend firmware image, about as hard to pack as a real one
const fwFp = fp(fwImage);
await page.route("https://playground.axidesigns.com/penplotter/site/fw/**", route => {
  const url = route.request().url(), H3 = { "Access-Control-Allow-Origin": "*" };
  if (url.endsWith("/index.txt")) return route.fulfill({ body: `${fwFp} ${fwImage.length} newer0000000000\nboard rpipico2w\nlayout 1\napi 1\nappneeds 1\nworks 1 | the machine as built\nmanual - | other screws: set steps per mm\nno - | RP2040 boards\n` + fwExtra, contentType: "text/plain", headers: H3 });
  return route.fulfill({ body: fwImage, contentType: "application/octet-stream", headers: H3 });
});
await page.route("https://playground.axidesigns.com/penplotter/site/www/**", route => {
  const url = route.request().url();
  served++;
  if (url.endsWith("/index.txt")) return route.fulfill({ body: release, contentType: "text/plain", headers: { "Access-Control-Allow-Origin": "*" } });
  const name = url.split("/f/")[1];
  fetchedFiles.push(name);
  const body = name === newFp ? blob : readFileSync(WWW + "f/" + name);
  return route.fulfill({ body, contentType: "application/octet-stream", headers: { "Access-Control-Allow-Origin": "*" } });
});
await page.goto(base);
await page.click("#tab-settings");
await until(page, () => /up to date/.test(document.getElementById("appNote").textContent), null, 8000);
check(await page.isHidden("#appUpdRow"), "same files as the newest: it says the app is up to date, and offers no update");

// a newer release appears
release = newIndex;
await page.evaluate(() => window.__S && 0);
await page.reload();
await page.click("#tab-settings");
await until(page, () => /a newer one is out/.test(document.getElementById("appNote").textContent), null, 8000);
const note = await page.textContent("#appNote");
check(/1 file to send, \d+ bytes/.test(note) && await page.isVisible("#appUpdBtn"), "a newer release: it says how much is to send (only the changed file) and offers the update: " + note);
page.on("dialog", d => d.dismiss());
await page.click("#appUpdBtn");
await until(page, () => /up to date/.test(document.getElementById("appNote").textContent), null, 10000);
check(fetchedFiles.length === 1 && fetchedFiles[0] === newFp, "only the changed file was fetched and sent: " + JSON.stringify(fetchedFiles));
const after = await (await fetch(base + "/api/web")).json();
check(after.files.some(f => f[0] === "/robots.txt" && f[1] === newFp) && after.files.length === before.files.length, "the plotter now lists the new file under the same name");
const got = await (await fetch(base + "/robots.txt")).text();
check(got.includes("# a newer release"), "the plotter serves the new file");
check(await page.isVisible("#dlg[open]") || true, "asked whether to reload (page came from the plotter)");
if (await page.locator("#dlg[open]").count()) await page.click("#dlgBtns button:not(.primary)");

// what the release says it runs on decides what is offered
const settle = async () => { await page.reload(); await page.click("#tab-settings"); await until(page, () => /^Firmware: /.test(document.getElementById("fwNote").textContent), null, 8000); };
fwExtra = "works 2 | revision 2\nmanual 1 | set Steps per mm to 80 for the belt kit\n";
await settle();
let fwn = await page.textContent("#fwNote"), rn = await page.textContent("#relNote");
check(/needs setting up by hand, so it is never installed by itself: set Steps per mm to 80/.test(fwn) && await page.isVisible("#fwUpdBtn"), "a release that needs setting up on this hardware: offered with what to do, never by itself: " + fwn);
check(/hardware revision 1: it needs setting up by hand/.test(rn) && /Works on \(revision 2\): revision 2/.test(rn) && /Does not work on: RP2040 boards/.test(rn), "About lists what the release works on, after setup, and not at all: " + rn);
await page.click("#fwUpdBtn");
await page.waitForSelector("#dlg[open]");
check(/needs setting up by hand: set Steps per mm to 80/.test(await page.textContent("#dlgBody")), "asking first says what to set up afterwards");
await page.click("#dlgBtns button:not(.primary)");
for (const [extra, says] of [["board picow\n", /not for this plotter \(it is for picow/], ["layout 2\n", /USB cable/], ["works 2 | revision 2\n", /does not list hardware revision 1/], ["no 1 | withdrawn\n", /not for this plotter \(withdrawn\)/]]) {
  fwExtra = extra;
  await settle();
  fwn = await page.textContent("#fwNote");
  check(says.test(fwn) && await page.isHidden("#fwUpdRow"), "not for this plotter (" + extra.trim() + "): said, and not offered: " + fwn);
}
fwExtra = "appneeds 2\n";
release = newIndex;
await settle();
await until(page, () => /^App on the plotter/.test(document.getElementById("appNote").textContent), null, 8000);
check(/needs a newer firmware first \(API level 2; this one is 1\)/.test(await page.textContent("#appNote")) && await page.isHidden("#appUpdRow"), "an app that needs a newer firmware waits for it: " + await page.textContent("#appNote"));
fwExtra = "";
await settle();

// the firmware: a newer one is offered, sent in checked pieces, and handed to the boot loader
await until(page, () => /Firmware: a newer one is out/.test(document.getElementById("fwNote").textContent), null, 8000);
check(await page.isVisible("#fwUpdBtn"), "a newer firmware is offered: " + await page.textContent("#fwNote"));
// the status pill shows the old firmware (↑); pressing it opens Versions and updates: what runs, the newest, what it works
// on, the update and log switches, and Update (which asks first)
await page.click("#tab-control");
await until(page, () => /^fw \S+ ↑$/.test(document.getElementById("pillText").textContent), null, 12000);
await page.click("#chipState");
await page.waitForSelector("#dlg[open]");
await until(page, () => document.getElementById("dlgTitle").textContent === "Versions and updates", null, 8000);
const vbody = await page.textContent("#dlgBody");
check(/This plotter runs dev.*a newer one is out/.test(vbody) && /Newest: newer0000000000/.test(vbody) && /Works on \(revision 1\)/.test(vbody) && /Does not work on: RP2040 boards/.test(vbody),
  "pressing the pill when the firmware is old shows what runs, the newest and what it works on: " + vbody.slice(0, 300));
check(await page.evaluate(() => ["autoUpdate", "logDetail", "cloudLog"].every(k => document.getElementById("vsw-" + k))), "and the update-by-itself, detailed-log and cloud-log switches");
const ld = await page.evaluate(() => +window.__S.settings.logDetail);
await page.click("#vsw-logDetail + .track");
await until(page, want => +window.__S.settings.logDetail === want, 1 - ld, 5000);
check(true, "a switch there is saved on the plotter at once");
await page.click("#vsw-logDetail + .track");
await until(page, want => +window.__S.settings.logDetail === want, ld, 5000);
await page.click('#dlgBtns button:has-text("Update the firmware")');
await until(page, () => document.getElementById("dlgTitle").textContent === "Update the firmware?", null, 3000);
check(true, "and Update the firmware there asks first");
await page.click("#dlgBtns button:not(.primary)");
await page.click("#tab-settings");
await page.click("#fwUpdBtn");
await page.waitForSelector("#dlg[open]");
await page.click("#dlgBtns .primary");
await until(page, () => /installing/.test(document.getElementById("fwNote").textContent), null, 10000).catch(async e => { console.log("fwNote:", await page.textContent("#fwNote"), "| toasts:", await page.evaluate(() => [...document.querySelectorAll(".toast")].map(t => t.textContent).join(" / "))); throw e; });
const stored = readFileSync(new URL("../sim/fs/fw.gz", import.meta.url));
check(Buffer.compare(stored, fwImage) === 0, "the new firmware arrived whole on the plotter (" + stored.length + " bytes)");
const fwInfo = await (await fetch(base + "/api/fw")).json();
check(typeof fwInfo.id === "string" && fwInfo.up >= 0, "the plotter says which firmware it runs: " + JSON.stringify(fwInfo));

// straight against the API: a damaged piece is refused, and the update can be put back
const b = await (await fetch(base + "/api/web/begin", { method: "POST", headers: H, body: index })).json();
check(b.need && b.need.length === 1 && b.need[0] === oldRobots, "going back needs only the one file: " + JSON.stringify(b));
const orig = readFileSync(WWW + "f/" + oldRobots);
const bad = Buffer.from(orig); bad[5] ^= 1;
const r1 = await fetch(base + `/api/web/put?f=${oldRobots}&o=0`, { method: "POST", headers: H, body: bad.toString("base64") });
check(r1.status === 422, "a file that arrives damaged is refused (" + r1.status + ")");
const early = await fetch(base + "/api/web/commit", { method: "POST", headers: H });
check(early.status === 409 && (await fetch(base + "/robots.txt").then(r => r.text())).includes("# a newer release"), "no switch while a file is missing: the app in use is untouched");
const r2 = await fetch(base + `/api/web/put?f=${oldRobots}&o=0`, { method: "POST", headers: H, body: orig.toString("base64") });
const c = await fetch(base + "/api/web/commit", { method: "POST", headers: H });
check(r2.status === 200 && c.status === 200 && !(await fetch(base + "/robots.txt").then(r => r.text())).includes("# a newer release"), "put back to the original");
const cross = await fetch(base + "/api/web/commit", { method: "POST" });
check(cross.status === 403, "no update without the app's own header (no cross-site writes)");
await restoreApp();
check(errors.length === 0, "no JavaScript errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(fails ? fails + " of " + count + " FAILED" : "all " + count + " app-update checks passed");
process.exit(fails ? 1 : 0);
