// The versions, so nobody has to hunt for them: the app's build and the plotter's firmware (the first characters of each),
// each with a mark: ✓ the newest published, ↑ a newer one is out (the app: press the status pill to load it), ? could not tell.
// The status pill at the top shows them in turn with the plotter's name and its state (main.js); "version" fires on a change.
import {emit, on} from "./util.js";
import {api, conn} from "./api.js";
import {checkFirmware} from "./appupdate.js";

const short = s => String(s || "").slice(0, 4);
const appHash = () => (((document.querySelector('script[src*="app.h-"]') || {}).src || "").match(/app\.h-([0-9a-f]+)\.js/) || [])[1] || "";
let app = {id: appHash(), mark: "?"}, fw = null;

function show() { emit("version"); }

// [{text, title, stale}] for the status pill: the app always, the firmware once a plotter has answered
export function versionItems() {
  const part = (name, id, mark) => [name, id, mark].filter(Boolean).join(" ");
  const out = [{text: part("app", short(app.id) || "dev", app.mark), stale: app.mark === "↑",
                title: `App build ${app.id || "dev"}${app.mark === "↑" ? ": a newer one is out, press to load it" : app.mark === "✓" ? ", the newest" : ""}`}];
  if (fw) out.push({text: part("fw", short(fw.id) || "?", fw.mark), stale: fw.mark === "↑",
                    title: `Plotter firmware ${fw.id}${fw.mark === "↑" ? ": a newer one is out, press to update it" : fw.mark === "✓" ? ", the newest" : ""}`});
  return out;
}
export const appStale = () => app.mark === "↑";
export const fwStale = () => !!fw && fw.mark === "↑";
export const appVersion = () => ({...app});

async function checkAppVersion() {
  if (location.protocol !== "https:" || !app.id) { app.mark = location.protocol === "https:" ? "?" : ""; return show(); }
  try {
    const html = await (await fetch(new URL("./", location.href).href + "?v=" + Date.now(), {cache: "no-store"})).text();
    const live = (html.match(/app\.h-([0-9a-f]+)\.js/) || [])[1];
    app.mark = !live ? "?" : live === app.id ? "✓" : "↑";
  } catch (e) { app.mark = "?"; }
  show();
}

async function checkFw() {
  if (!conn.mode || conn.mode === "demo") { fw = null; return show(); }
  let have;
  try { have = await api.web("GET", "/api/fw"); } catch (e) { fw = {id: "old", mark: "?"}; return show(); }
  fw = {id: have.id, mark: "?"};
  show();
  try { const r = await checkFirmware(); fw.mark = r.state === "same" ? "✓" : r.state === "update" || r.state === "manual" ? "↑" : "?"; } catch (e) { /* leave ? */ }
  show();
}

export function initVersion() {
  show();
  checkAppVersion();
  setInterval(checkAppVersion, 5 * 60 * 1000);
  let seen = "";
  setTimeout(() => { if (!seen && conn.mode) { seen = conn.mode + conn.label; checkFw(); } }, 3000);      // connected before this was listening
  on("conn", () => { const k = conn.mode + conn.label; if (k !== seen) { seen = k; setTimeout(checkFw, 3000); } });
  on("appupdated", () => setTimeout(checkFw, 2000));
  setInterval(() => { if (conn.mode && conn.mode !== "demo") checkFw(); }, 5 * 60 * 1000);
}
