// The versions at the top, so nobody has to hunt for them: the app's build and the plotter's firmware (the first characters of
// each), each with a mark: ✓ the newest published, ↑ a newer one is out (the app: press to load it), ? could not tell.
import {$, on} from "./util.js";
import {api, conn} from "./api.js";
import {checkFirmware} from "./appupdate.js";

const short = s => String(s || "").slice(0, 4);
const appHash = () => (((document.querySelector('script[src*="app.h-"]') || {}).src || "").match(/app\.h-([0-9a-f]+)\.js/) || [])[1] || "";
let app = {id: appHash(), mark: "?"}, fw = null;

function show() {
  const el = $("verTag");
  if (!el) return;
  const part = (name, id, mark) => [name, id, mark].filter(Boolean).join(" ");
  let t = part("app", short(app.id) || "dev", app.mark);
  if (fw) t += " · " + part("fw", short(fw.id) || "?", fw.mark);
  el.textContent = t;
  el.title = `App build ${app.id || "dev"}${app.mark === "↑" ? " (a newer one is out: press to load it)" : app.mark === "✓" ? " (the newest)" : ""}` +
             (fw ? `. Plotter firmware ${fw.id}${fw.mark === "↑" ? " (a newer one is out: Settings, About)" : fw.mark === "✓" ? " (the newest)" : ""}` : "");
  el.classList.toggle("stale", app.mark === "↑" || (fw && fw.mark === "↑"));
}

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
  const el = $("verTag");
  el.onclick = () => { if (app.mark === "↑") location.reload(); else $("aboutBtn").click(); };
  show();
  checkAppVersion();
  setInterval(checkAppVersion, 5 * 60 * 1000);
  let seen = "";
  setTimeout(() => { if (!seen && conn.mode) { seen = conn.mode + conn.label; checkFw(); } }, 3000);      // connected before this was listening
  on("conn", () => { const k = conn.mode + conn.label; if (k !== seen) { seen = k; setTimeout(checkFw, 3000); } });
  on("appupdated", () => setTimeout(checkFw, 2000));
  setInterval(() => { if (conn.mode && conn.mode !== "demo") checkFw(); }, 5 * 60 * 1000);
}
