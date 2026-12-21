// Updating the web app on the plotter, file by file. The plotter keeps the app's files in its flash storage, each under a
// fingerprint (lib/plotcore/webstore.h); the newest copies live on the web, next to the app (site/www/). This compares the two lists,
// sends only the files the plotter does not have, then has it switch over in one step: a cut-off update changes nothing.
import {api, conn} from "./api.js";

// where the newest files are: next to this page when it comes from the web, else the public copy (a page served by the plotter
// itself can reach it when the phone has internet, i.e. when the plotter is on the home Wi-Fi)
export const HOSTED = "https://playground.axidesigns.com/penplotter/site/";
const source = () => (location.protocol === "https:" ? new URL("www/", location.href).href : HOSTED + "www/");

function parse(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const m = /^([0-9a-f]{16}) (\d+) ([01]) (\/\S+)$/.exec(line.trim());
    if (m) out.push({fp: m[1], size: +m[2], gz: m[3], path: m[4]});
  }
  return out;
}

// What a release says about itself (site/fw/index.txt; the same rules as lib/plotcore/release.h): the firmware's line, then
// board, flash layout, API level, the API level its app needs, and the hardware revisions it works on by itself, after setting
// up by hand, or not at all, each with words for people.
export function parseRelease(text) {
  const lines = String(text).split("\n").map(l => l.trim());
  const m = /^([0-9a-f]{16}) (\d+) (\S+)/.exec(lines[0] || "");
  if (!m) return null;
  const rel = {fp: m[1], size: +m[2], id: m[3], board: "", layout: -1, api: -1, appneeds: -1,
               works: {revs: [], note: ""}, manual: {revs: [], note: ""}, no: {revs: [], note: ""}};
  for (const l of lines.slice(1)) {
    if (!l || l[0] === "#") continue;
    const sp = l.indexOf(" "), key = sp < 0 ? l : l.slice(0, sp), rest = sp < 0 ? "" : l.slice(sp + 1).trim();
    if (key === "board") rel.board = rest;
    else if (key === "date") rel.date = rest;
    else if (key === "layout" || key === "api" || key === "appneeds") rel[key] = parseInt(rest, 10);
    else if (key === "works" || key === "manual" || key === "no") {
      const bar = rest.indexOf("|"), revs = (bar < 0 ? rest : rest.slice(0, bar)).trim();
      rel[key] = {revs: revs === "-" ? [] : revs.split(/[ ,]+/).map(Number).filter(n => n > 0 && n < 256), note: bar < 0 ? "" : rest.slice(bar + 1).trim()};
    }
  }
  return rel;
}
// {fit: works | manual | no | board | layout, why} for a plotter that reports {board, layout, hw} (GET /api/fw)
export function releaseFit(rel, have) {
  const board = have.board || "rpipico2w", layout = have.layout ?? 1, hw = have.hw ?? 1;
  if (rel.board !== board) return {fit: "board", why: `it is for ${rel.board || "an unnamed board"}, not this plotter's ${board}`};
  if (rel.layout !== layout) return {fit: "layout", why: "it changes how the plotter's flash is laid out: flash it with the USB cable"};
  if (rel.no.revs.includes(hw)) return {fit: "no", why: rel.no.note};
  if (rel.works.revs.includes(hw)) return {fit: "works", why: rel.works.note};
  if (rel.manual.revs.includes(hw)) return {fit: "manual", why: rel.manual.note};
  return {fit: "no", why: "it does not list hardware revision " + hw};
}
async function fetchRelease() {
  const r = await fetch(fwSource() + "index.txt", {cache: "no-store"});
  if (!r.ok) throw new Error("HTTP " + r.status);
  const rel = parseRelease(await r.text());
  if (!rel) throw new Error("unreadable release description");
  return rel;
}
// when a firmware was published, by its id (fw/history.txt; "" when unknown, as for firmware from before 2026-12-21)
export async function firmwareDate(id) {
  try {
    const r = await fetch(fwSource() + "history.txt", {cache: "no-store"});
    if (!r.ok) return "";
    const line = (await r.text()).split("\n").find(l => l.startsWith(id + " "));
    return line ? line.slice(id.length + 1).trim() : "";
  } catch (e) { return ""; }
}
// what the plotter's firmware is: GET /api/fw (firmware from before API levels counts as level 1, the first)
async function firmwareInfo() {
  try { const f = await api.web("GET", "/api/fw"); return {api: 1, ...f}; } catch (e) { return {api: 1}; }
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
  // the release's app may need a newer firmware than the plotter has: then it waits for that firmware
  try {
    const rel = await fetchRelease(), fw = await firmwareInfo();
    if (rel.appneeds > fw.api) return {state: "needs-firmware", need: rel.appneeds, have: fw.api};
  } catch (e) { return {state: "no-source", error: e.message}; }
  const now = new Map(have.files.map(([path, fp, size]) => [path, {path, fp, size}]));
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
  let rel;
  try { rel = await fetchRelease(); } catch (e) { return {state: "no-source", error: e.message, id: have.id}; }
  const {fit, why} = releaseFit(rel, have);
  const plan = {fp: rel.fp, size: rel.size, id: rel.id, from: have.id, free: have.free, up: have.up, rel, fit, why, hw: have.hw ?? 1};
  if (have.id === plan.id) return {state: "same", ...plan};
  return {state: fit === "works" ? "update" : fit === "manual" ? "manual" : "not-for", ...plan};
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
