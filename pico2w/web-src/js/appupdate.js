// Updating the web app on the plotter, file by file. The plotter keeps the app's files in its flash storage, each under a
// fingerprint (lib/plotcore/webstore.h); the newest copies live on the web, next to the app (site/www/). This compares the two lists,
// sends only the files the plotter does not have, then has it switch over in one step: a cut-off update changes nothing.
import {api, conn} from "./api.js";

// where the newest files are: next to this page when it comes from the web, else the public copy (a page served by the plotter
// itself can reach it when the phone has internet, i.e. when the plotter is on the home Wi-Fi)
export const HOSTED = "https://playground.axidesigns.com/penplotter/site/";
const source = () => (location.protocol === "https:" ? new URL("www/", location.href).href : HOSTED + "www/");
// the plotter's backup copy of the source code: 1.1 MB and different in every release, so an update keeps the one the plotter has
// (there is not room for two at once); flashing a firmware file brings it up to date
const SOURCE_TAR = "/penplotter-source.tar.gz";

function parse(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const m = /^([0-9a-f]{16}) (\d+) ([01]) (\/\S+)$/.exec(line.trim());
    if (m) out.push({fp: m[1], size: +m[2], gz: m[3], path: m[4]});
  }
  return out;
}

// What an update would do: {state: "same" | "update" | "old-firmware" | "unreachable", files, bytes, plan}
export async function checkApp() {
  if (conn.mode === "demo" || !conn.mode) return {state: "none"};
  let have;
  try { have = await api.web("GET", "/api/web"); } catch (e) { return {state: e.code === 404 ? "old-firmware" : "unreachable", error: e.message}; }
  let want;
  try {
    const r = await fetch(source() + "index.txt", {cache: "no-store"});
    if (!r.ok) throw new Error("HTTP " + r.status);
    want = parse(await r.text());
    if (!want.length) throw new Error("empty list");
  } catch (e) { return {state: "no-source", error: e.message}; }
  const now = new Map(have.files.map(([path, fp, size]) => [path, {path, fp, size}]));
  const old = now.get(SOURCE_TAR);
  want = want.filter(f => f.path !== SOURCE_TAR);
  if (old) want.push({fp: old.fp, size: old.size, gz: "0", path: SOURCE_TAR});
  const stored = new Set(have.files.map(f => f[1]));
  const send = new Map();
  for (const f of want) if (!stored.has(f.fp)) send.set(f.fp, f.size);
  const same = want.length === now.size && want.every(f => now.has(f.path) && now.get(f.path).fp === f.fp);
  const bytes = [...send.values()].reduce((a, b) => a + b, 0);
  return {state: same ? "same" : "update", files: send.size, bytes, want, free: have.free};
}

const b64 = bytes => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

// Do it. onProgress(sent, total) in bytes. Returns {files, bytes}.
export async function updateApp(plan, onProgress = () => {}) {
  const index = plan.want.map(f => `${f.fp} ${f.size} ${f.gz} ${f.path}`).join("\n") + "\n";
  const begun = await api.web("POST", "/api/web/begin", index);
  const need = begun.need || [];
  const total = begun.bytes || 0;
  // a piece fits in one request line: the plotter takes lines of up to 6000 characters over Bluetooth and USB
  const piece = conn.mode === "http" ? 24576 : 3072;
  let sent = 0;
  onProgress(0, total);
  for (const fp of need) {
    const r = await fetch(source() + "f/" + fp, {cache: "no-store"});
    if (!r.ok) throw new Error("could not fetch a file of the new app (HTTP " + r.status + ")");
    const bytes = new Uint8Array(await r.arrayBuffer());
    for (let tries = 0; ; tries++) {
      try {
        for (let o = 0; o < bytes.length; o += piece) {
          const part = bytes.subarray(o, o + piece);
          for (let t = 0; ; t++) {
            try { await api.web("POST", `/api/web/put?f=${fp}&o=${o}`, b64(part)); break; }
            catch (e) { if (e.code === 422 || e.code === 507 || t >= 2) throw e; }      // a lost piece: send it again
          }
          sent += part.length;
          onProgress(sent, total);
        }
        break;
      } catch (e) {
        if (e.code !== 422 || tries >= 1) throw e;      // arrived damaged: the whole file once more
        sent -= bytes.length;
      }
    }
  }
  await api.web("POST", "/api/web/commit");
  return {files: need.length, bytes: total};
}

export const kb = n => (n < 1024 ? n + " bytes" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB");

// ---------- the firmware, over the air ----------
// The newest firmware is published next to the app (site/fw: firmware.gz and "<fingerprint> <size> <id>"). The plotter says which
// it runs (/api/fw: an id made from its sources). An update sends the gzipped image in pieces, each checked, then the plotter's boot
// loader installs it at a restart (copying only the 4 KB pages that differ). Settings and the app's files are kept.
const fwSource = () => source().replace(/www\/$/, "fw/");

export async function checkFirmware() {
  if (conn.mode === "demo" || !conn.mode) return {state: "none"};
  let have;
  try { have = await api.web("GET", "/api/fw"); } catch (e) { return {state: e.code === 404 ? "old-firmware" : "unreachable", error: e.message}; }
  let line;
  try {
    const r = await fetch(fwSource() + "index.txt", {cache: "no-store"});
    if (!r.ok) throw new Error("HTTP " + r.status);
    line = (await r.text()).trim();
  } catch (e) { return {state: "no-source", error: e.message, id: have.id}; }
  const m = /^([0-9a-f]{16}) (\d+) (\S+)$/.exec(line);
  if (!m) return {state: "no-source", error: "unreadable list", id: have.id};
  const plan = {fp: m[1], size: +m[2], id: m[3], from: have.id, free: have.free, up: have.up};
  return {state: have.id === plan.id ? "same" : "update", ...plan};
}

export async function updateFirmware(plan, onProgress = () => {}) {
  const r = await fetch(fwSource() + "firmware.gz", {cache: "no-store"});
  if (!r.ok) throw new Error("could not fetch the new firmware (HTTP " + r.status + ")");
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length !== plan.size) throw new Error("the new firmware is not the size its list says");
  await api.web("POST", "/api/fw/begin", `${plan.fp} ${plan.size}`);
  const piece = conn.mode === "http" ? 24576 : 3072;
  onProgress(0, bytes.length);
  for (let o = 0; o < bytes.length; o += piece) {
    const part = bytes.subarray(o, o + piece);
    for (let t = 0; ; t++) {
      try { await api.web("POST", `/api/fw/put?o=${o}`, b64(part)); break; }
      catch (e) { if (e.code === 422 || e.code === 507 || t >= 2) throw e; }
    }
    onProgress(o + part.length, bytes.length);
  }
  await api.web("POST", "/api/fw/install");      // the plotter restarts about 1.5 s later and installs it
  return {bytes: bytes.length};
}
