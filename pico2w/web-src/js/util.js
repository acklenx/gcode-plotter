// Small DOM and formatting helpers shared by every screen.
import * as diag from "./diag.js";
export const $ = id => document.getElementById(id);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// h("div", {class:"x", onclick: fn}, child, "text")
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else if (k === "style") Object.assign(el.style, v);          // object form only (CSP-safe)
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}

export function icon(name, cls) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ic" + (cls ? " " + cls : ""));
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

export function toast(text, kind) {
  if (kind === "err") diag.log("error", text);      // only what went wrong (2026-12-20: every message made the log long)
  const t = h("div", {class: "toast" + (kind ? " " + kind : ""), text});
  $("toasts").append(t);
  setTimeout(() => t.remove(), kind === "err" ? 5200 : 2600);
}

// In-page dialog (the browser's own alert/confirm are blocked in some embeds).
export function dialog({title, body, buttons}) {
  return new Promise(resolve => {
    const dlg = $("dlg");
    $("dlgTitle").textContent = title;
    const b = $("dlgBody");
    b.replaceChildren(...(Array.isArray(body) ? body : [typeof body === "string" ? h("p", {text: body}) : body]).filter(Boolean));
    const done = v => { dlg.close(); resolve(v); };
    $("dlgBtns").replaceChildren(...buttons.map(bt =>
      h("button", {type: "button", class: "btn " + (bt.kind || ""), text: bt.label, onclick: () => done(bt.value)})));
    dlg.oncancel = e => { e.preventDefault(); done(null); };
    dlg.showModal();
  });
}
export const confirmBox = (title, text, yes = "Yes", kind = "primary") =>
  dialog({title, body: text, buttons: [{label: "Cancel", value: false, kind: "ghost"}, {label: yes, value: true, kind}]});
export async function promptBox(title, label, value = "") {
  const input = h("input", {type: "text", value, "aria-label": label});
  const r = await dialog({title, body: [h("p", {text: label}), input],
    buttons: [{label: "Cancel", value: false, kind: "ghost"}, {label: "OK", value: true, kind: "primary"}]});
  return r ? input.value.trim() : null;
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + " s";
  if (sec < 3600) return Math.floor(sec / 60) + " min " + String(sec % 60).padStart(2, "0") + " s";
  return Math.floor(sec / 3600) + " h " + Math.round((sec % 3600) / 60) + " min";
}
export const fmtMm = v => (v >= 1000 ? (v / 1000).toFixed(2) + " m" : Math.round(v) + " mm");

export function download(name, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], {type}));
  const a = h("a", {href: url, download: name});
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Segmented radio groups: <div role=radiogroup><button role=radio data-x=..>
export function segmented(group, attr, onChange) {
  const btns = [...group.querySelectorAll("[role=radio]")];
  const set = (value, fire) => {
    for (const b of btns) {
      const on = b.dataset[attr] === String(value);
      b.setAttribute("aria-checked", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    }
    if (fire) onChange(value);
  };
  btns.forEach((b, i) => {
    b.tabIndex = b.getAttribute("aria-checked") === "true" ? 0 : -1;
    b.addEventListener("click", () => set(b.dataset[attr], true));
    b.addEventListener("keydown", e => {
      const d = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      const n = btns[(i + d + btns.length) % btns.length];
      n.focus();
      set(n.dataset[attr], true);
    });
  });
  return {set: v => set(v, false), get: () => (btns.find(b => b.getAttribute("aria-checked") === "true") || btns[0]).dataset[attr]};
}

// Tiny event bus.
const listeners = {};
export const on = (name, fn) => { (listeners[name] ||= []).push(fn); };
export const emit = (name, data) => { for (const fn of listeners[name] || []) fn(data); };

export const prefs = {
  get(key, def) {
    try { const v = localStorage.getItem("plotter." + key); return v === null ? def : JSON.parse(v); } catch (e) { return def; }
  },
  set(key, value) { try { localStorage.setItem("plotter." + key, JSON.stringify(value)); } catch (e) { /* private mode */ } },
};
