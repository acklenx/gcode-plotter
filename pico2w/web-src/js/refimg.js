// A picture to trace over by hand (onion skin): shown faded under the paper, never plotted. Loaded from a file, from the
// clipboard (paste) or from a link; moved and resized on the paper while "Move and resize the picture" is on; remembered on
// this device (pictures over about 2 MB are scaled down first so they fit).
import {$, h, toast, dialog, prefs} from "./util.js";
import {S} from "./app.js";

let ref = null;      // {img, src, x, y, w, h, alpha, show}

function save() {
  if (!ref) { prefs.set("refimg", null); return; }
  const keep = {src: ref.src, x: ref.x, y: ref.y, w: ref.w, h: ref.h, alpha: ref.alpha, show: ref.show};
  try { localStorage.setItem("plotter.refimg", JSON.stringify(keep)); }
  catch (e) { prefs.set("refimg", {...keep, src: ""}); }      // too big to keep: placement only
}
function apply() {
  S.paper.set({ref, refAdjust: !!ref && $("refAdjust").checked});
  $("refCtl").hidden = !ref;
  $("refBtn").setAttribute("aria-pressed", ref ? "true" : "false");
  if (ref) { $("refAlpha").value = String(ref.alpha); $("refHide").textContent = ref.show ? "Hide" : "Show"; }
}
// one place to bring in a picture: a file on this device, or a link (pasting a picture or a link into the box works too)
function chooser() {
  const input = h("input", {type: "url", id: "refUrlIn", placeholder: "https://…/picture.png", "aria-label": "Link to a picture", class: "wide", inputmode: "url"});
  const close = () => $("dlg").close();
  const go = () => {
    const url = (input.value || "").trim();
    if (!url) { input.focus(); return; }
    if (!/^https:\/\//i.test(url)) { toast("Use a link that starts with https://", "err"); return; }
    close(); fromSrc(url);
  };
  input.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); go(); } };
  input.onpaste = e => {
    const item = [...(e.clipboardData || {}).items || []].find(i => i.type.startsWith("image/"));
    if (item) { e.preventDefault(); close(); fromBlob(item.getAsFile()); }
  };
  dialog({title: "Trace over a picture", body: [
    h("p", {class: "note", text: "Shown faded under the paper so you can draw over it with Sketch. It is never plotted. PNG, JPG, GIF, WebP, AVIF or SVG."}),
    h("button", {type: "button", class: "btn wide", id: "refPickFile", onclick: () => { close(); $("refFileIn").click(); }},
      h("span", {text: "Choose a picture on this device"})),
    h("p", {text: "Or paste a link to a picture:"}), input,
    h("button", {type: "button", class: "btn primary wide", id: "refGo", onclick: go}, h("span", {text: "Show it"}))],
    buttons: [{label: "Cancel", value: null, kind: "ghost"}]});
}
function loadImg(src) {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error("could not load that picture (the link may not be a picture, or the site does not allow it)"));
    img.src = src;
  });
}
// fit inside the drawing area, in the middle
function place(img, src) {
  const a = S.paper.area, iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const s = Math.min(a.w / iw, a.h / ih), w = iw * s, hh = ih * s;
  ref = {img, src, x: (a.w - w) / 2, y: (a.h - hh) / 2, w, h: hh, alpha: ref ? ref.alpha : 0.4, show: true};
  apply(); save();
  toast("Picture placed under the paper. Trace it with Sketch; the slider above the paper sets how faint it is. It is never plotted.", "ok");
}
async function fromSrc(src) {
  try { place(await loadImg(src), src); } catch (e) { toast(e.message, "err"); }
}
// a file or pasted picture, kept as a data URL (scaled down to 2000 px on the long side when large) so it is remembered
async function fromBlob(blob) {
  try {
    let src = await new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => fail(new Error("could not read that file")); r.readAsDataURL(blob); });
    let img = await loadImg(src);
    if (src.length > 2.5e6) {
      const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement("canvas");
      cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      src = cv.toDataURL("image/jpeg", 0.85);
      img = await loadImg(src);
    }
    place(img, src);
  } catch (e) { toast(e.message, "err"); }
}

export function initRefImage() {
  $("refFile").onclick = () => $("refFileIn").click();
  $("refFileIn").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) fromBlob(f); };
  $("refUrl").onclick = chooser;
  $("refBtn").onclick = chooser;
  // a picture pasted while the sketch tool is open
  document.addEventListener("paste", e => {
    if ($("sketchWrap").hidden || /^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "")) return;
    const item = [...(e.clipboardData || {}).items || []].find(i => i.type.startsWith("image/"));
    if (item) { e.preventDefault(); fromBlob(item.getAsFile()); return; }
    const text = (e.clipboardData && e.clipboardData.getData("text")) || "";
    if (/^https:\/\/\S+\.(png|jpe?g|gif|webp|avif|svg)(\?\S*)?$/i.test(text.trim())) { e.preventDefault(); fromSrc(text.trim()); }
  });
  $("refAdjust").onchange = () => apply();
  $("refAlpha").oninput = e => { if (!ref) return; ref.alpha = +e.target.value; S.paper.invalidate(); };
  $("refAlpha").onchange = () => save();
  $("refHide").onclick = () => { if (!ref) return; ref.show = !ref.show; apply(); save(); };
  $("refRemove").onclick = () => { ref = null; $("refAdjust").checked = false; apply(); save(); };
  S.paper.onRefChange = save;
  // the one from last time
  const kept = prefs.get("refimg", null);
  if (kept && kept.src) loadImg(kept.src).then(img => { ref = {...kept, img}; apply(); }).catch(() => {});
  window.__ref = () => ref && {x: ref.x, y: ref.y, w: ref.w, h: ref.h, alpha: ref.alpha, show: ref.show};      // for the automated tests
}
