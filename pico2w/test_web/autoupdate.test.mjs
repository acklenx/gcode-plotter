// "Update by itself" (lib/plotcore/autoupdate.cpp in the simulator, and the Settings page): a simulator of its own on port 8178,
// whose "internet" (SIM_UPDATE_DIR) is a folder laid out as the published site, holding a newer release with one file changed.
//   node test_web/autoupdate.test.mjs
import { createRequire } from "module";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, cpSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gzipSync, gunzipSync } from "zlib";
import { createHash } from "crypto";
import { spawn } from "child_process";
const require = createRequire(process.env.PW_REQUIRE || import.meta.url);
const { chromium } = require("playwright");
const PORT = 8178, base = `http://localhost:${PORT}`;
const WWW = new URL("../../site/www/", import.meta.url).pathname;
const DATA = new URL("../data/www/", import.meta.url).pathname;
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
async function until(pg, fn, arg, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (await pg.evaluate(fn, arg)) return;
    if (Date.now() > end) throw new Error("timed out waiting for: " + fn);
    await new Promise(r => setTimeout(r, 80));
  }
}
const H = { "X-Requested-With": "plotter" };
const fp = b => createHash("sha256").update(b).digest("hex").slice(0, 16);

// a release in a folder: the build's files with robots.txt changed to text
function release(dir, text) {
  const index = readFileSync(WWW + "index.txt", "utf8");
  const line = index.split("\n").find(l => l.endsWith(" /robots.txt"));
  const blob = gzipSync(Buffer.from(gunzipSync(readFileSync(WWW + "f/" + line.split(" ")[0])).toString() + text), { level: 9 });
  mkdirSync(join(dir, "www"), { recursive: true });
  cpSync(WWW + "f", join(dir, "www/f"), { recursive: true });
  writeFileSync(join(dir, "www/f", fp(blob)), blob);
  writeFileSync(join(dir, "www/index.txt"), index.replace(line, `${fp(blob)} ${blob.length} 1 /robots.txt`));
  mkdirSync(join(dir, "fw"), { recursive: true });
  writeFileSync(join(dir, "fw/index.txt"), "0123456789abcdef 5000 dev\nboard pico2w\nlayout 1\napi 1\nappneeds 1\nworks 1 | the machine as built\nmanual - | other screws: set steps per mm\nno - | RP2040 boards\n");      // the simulator's firmware id: up to date
  return { index: readFileSync(join(dir, "www/index.txt"), "utf8"), blob };
}

const tmp = mkdtempSync(join(tmpdir(), "autoupd-"));
const site = join(tmp, "site"), fs = join(tmp, "fs");
const rel = release(site, "# released while the plotter was not looking\n");
mkdirSync(fs);
cpSync(DATA, join(fs, "www"), { recursive: true });      // as freshly flashed
const sim = spawn(new URL(process.env.SIM_BIN || "../sim/plotsim", import.meta.url).pathname, [String(PORT)], { env: { ...process.env, SIM_FS: fs, SIM_UPDATE_DIR: site, SIM_SPEED: "40" }, stdio: "ignore" });
const browser = await chromium.launch();
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + "/api/who"); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const robots = async () => (await fetch(base + "/robots.txt")).text();
  check(!/not looking/.test(await robots()), "the simulator starts with the app it was flashed with");
  const u0 = await (await fetch(base + "/api/update")).json();
  check(u0.on === false && u0.online === true && u0.ago === -1, "off unless chosen: " + JSON.stringify(u0));

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.route("https://playground.axidesigns.com/**", r => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(base);
  await page.click("#tab-settings");
  const sw = page.locator('label.switch:has-text("Update by itself") input');
  check(await sw.count() === 1 && !(await sw.isChecked()), "Settings, Wi-Fi: an Update by itself switch, off");
  await until(page, () => /Updates by itself: off/.test(document.getElementById("autoNote").textContent), null, 8000);
  check(await page.isVisible("#autoChk"), "About: what the plotter's updater last did, and a button to have it look now");

  // "look now", with the setting off and someone right there: it fetches the newer release, only the changed file
  await page.click("#autoChk");
  await until(page, () => /Last look just now: app updated \(1 file\), firmware up to date/.test(document.getElementById("autoNote").textContent), null, 10000);
  check(/not looking/.test(await robots()), "the plotter serves the file from the newer release: " + (await page.textContent("#autoNote")));
  const list = await (await fetch(base + "/api/web")).json();
  check(list.files.some(f => f[0] === "/robots.txt" && f[1] === fp(rel.blob)), "its list of files is the release's");

  // switched on: saved like any setting, and it says when it will look next
  await page.evaluate(() => { document.getElementById("set-wifi").open = true; });
  await page.click('label.switch:has-text("Update by itself")');
  await page.click("#set-wifi .row button.primary:has-text(\"Save\")");
  await until(page, () => /Updates by itself: on/.test(document.getElementById("autoNote").textContent), null, 8000);
  const u1 = await (await fetch(base + "/api/update")).json();
  check(u1.on === true && u1.next >= 0 && u1.next <= 6 * 3600, "on: the next look is due (" + u1.next + " s)");
  check(/Next look in \d+ (min|h), if nobody is using it then/.test(await page.textContent("#autoNote")), "it says when: " + (await page.textContent("#autoNote")));
  await page.reload();
  await page.click("#tab-settings");
  await until(page, () => [...document.querySelectorAll("label.switch")].some(l => /Update by itself/.test(l.textContent) && l.querySelector("input").checked), null, 5000);
  check(true, "the setting is kept");

  // the plotter holds back its own app update while it is fetching one itself
  const s = await (await fetch(base + "/api/web/begin", { method: "POST", headers: H, body: rel.index })).status;
  check(s === 200, "when it is not fetching, the app's own update is let through (" + s + ")");
  check(errors.length === 0, "no page errors: " + errors.join("; "));
} finally {
  await browser.close();
  sim.kill();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `${fails} of ${count} checks FAILED` : `all ${count} auto-update checks passed`);
process.exit(fails ? 1 : 0);
