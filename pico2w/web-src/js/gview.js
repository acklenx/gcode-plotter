// G-code shown as coloured words, each with a tooltip: what the word means,
// then what the whole line does. Used by the follow-along view, the console
// log and the cheat sheet.
import {h} from "./util.js";
import {explain} from "./gexplain.js";

// A line of G-code as a row of word spans. st is the state before the line
// (see gexplain.js); without it the notes are general rather than worked out.
export function gline(text, st, ex) {
  const e = ex || explain(text, st);
  const el = h("span", {class: "gline", "data-sum": e.summary, "data-name": e.name, "data-line": text});
  e.parts.forEach((p, i) => {
    if (i) el.append(" ");
    el.append(h("span", {class: "tok k-" + p.kind, "data-name": p.name, "data-tip": p.detail, text: p.text}));
  });
  if (!e.parts.length) el.append(h("span", {class: "tok k-note", text: text || " "}));
  return el;
}

// Several lines (a recipe, a snippet) as a block.
export const gblock = code => code.split(/\r?\n/).map(l => h("div", {}, gline(l)));

let tip = null, shownFor = null;
function hide() { if (tip) tip.hidden = true; shownFor = null; }

function place(key) {
  // under the thing, or above it when there is no room below
  const r = key.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
  tip.style.left = Math.max(8, Math.min(vw - tw - 8, r.left + r.width / 2 - tw / 2)) + "px";
  tip.style.top = (r.bottom + 8 + th > vh - 8 && r.top - 8 - th > 8 ? r.top - 8 - th : r.bottom + 8) + "px";
}
function show(target) {
  // anything marked .tipme explains itself the same way: a name and a few plain sentences
  const any = target.closest(".tipme");
  if (any) {
    if (any === shownFor) return;
    shownFor = any;
    if (!tip) { tip = h("div", {class: "gtip", role: "tooltip", id: "gtip"}); document.body.append(tip); }
    tip.replaceChildren(h("div", {class: "gtiphead"}, h("b", {text: any.dataset.name || ""})), ...String(any.dataset.tip || "").split("\n").map(t => h("p", {text: t})));
    tip.hidden = false;
    place(any);
    return;
  }
  const line = target.closest(".gline");
  if (!line) return hide();
  const tok = target.closest(".tok"), key = tok || line;
  if (key === shownFor) return;
  shownFor = key;
  if (!tip) { tip = h("div", {class: "gtip", role: "tooltip", id: "gtip"}); document.body.append(tip); }
  const kids = [];
  if (tok && tok.dataset.tip) {
    kids.push(h("div", {class: "gtiphead"}, h("span", {class: tok.className, text: tok.textContent}), h("b", {text: tok.dataset.name})),
      h("p", {text: tok.dataset.tip}));
  }
  kids.push(h("div", {class: "gtipline"}, h("span", {class: "gtiplabel", text: tok && tok.dataset.tip ? "The whole line" : line.dataset.name}),
    h("code", {text: line.dataset.line})), h("p", {text: line.dataset.sum}));
  tip.replaceChildren(...kids);
  tip.hidden = false;
  // place under the word, or above it when there is no room below
  const r = key.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const x = Math.max(8, Math.min(vw - tw - 8, r.left + r.width / 2 - tw / 2));
  const y = r.bottom + 8 + th > vh - 8 && r.top - 8 - th > 8 ? r.top - 8 - th : r.bottom + 8;
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}

export function initTips() {
  document.addEventListener("pointerover", e => { if (e.target.closest) show(e.target); });
  document.addEventListener("pointerout", e => { if (e.pointerType === "mouse" && (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest(".gline, .tipme"))) hide(); });
  document.addEventListener("pointerdown", e => { if (!e.target.closest || !e.target.closest(".gline, .tipme")) hide(); });
  document.addEventListener("focusin", e => { if (e.target.closest && e.target.closest(".tipme")) show(e.target); });
  document.addEventListener("focusout", e => { if (e.target.closest && e.target.closest(".tipme")) hide(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); });
  window.addEventListener("scroll", hide, {passive: true, capture: true});
}
