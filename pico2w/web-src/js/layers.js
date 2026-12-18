// The strip of layer thumbnails beside the paper. Layers are drawn from the first
// to the last. Click one to select it (again to let go), drag it to change the order.
import {$, h, on, emit, toast, icon, clamp, confirmBox} from "./util.js";
import {S, jobActive} from "./app.js";
import {thumbnail} from "./paper.js";
import {buildPlan} from "./plan.js";
import {PALETTE} from "./generators.js";
import {makePause, recolor, colorName, isGroup, leavesOf, leafCount} from "./doc.js";
import {setHidden, isBlank, addItem, addBlankLayer, clearAll, removeItem, moveItem, selectItem, itemById, replan, alignItems, distributeItems, matchSize, centreOnPaper, duplicateItems, nudgeItems, removeSelected, copyText, pasteText, hasClip, groupSelected, ungroupSelected, snapshot, restore, holdHistory, undo, redo, canUndo, canRedo} from "./draw.js";

let dragging = null;

function thumb(d, i) {
  const pause = d.kind === "pause", sel = S.sels.includes(d.id);
  const pic = pause ? h("span", {class: "pausepic"}, icon("pause")) : h("canvas", {width: 96, height: 96, "aria-hidden": "true"});
  // a hidden layer is not in the plan: its picture is worked out on its own, so it can still be told apart
  let own = [];
  if (d.hidden && !pause) { try { const p = buildPlan([d], S.settings); own = p ? p.strokes : []; } catch (e) { own = []; } }
  if (!pause) thumbnail(pic, d.hidden ? own : S.plan ? S.plan.strokes.filter(s => s.item === d.id) : [], 96, 0.1);
  // a group shows how many layers are in it, however deeply: "Hello (3)"
  const n = isGroup(d) ? leafCount(d) : 0, shown = pause ? "Pen change" : n ? `${d.name} (${n})` : d.name;
  const label = (pause ? "Pen change: " + (d.text || "") : n ? `${d.name}, a group of ${n} layers` : d.name) + (d.hidden ? ", hidden" : "");
  const b = h("button", {type: "button", class: "lthumb" + (pause ? " pause" : "") + (d.hidden ? " hid" : ""), "data-hidden": d.hidden ? "1" : null, role: "option", "aria-selected": sel ? "true" : "false", "data-id": d.id, "data-main": S.sel === d.id ? "1" : null, "data-group": n ? String(n) : null,
    "aria-label": `Layer ${i + 1}: ${label}`, title: label}, pic, h("span", {class: "lname", text: shown}), n ? h("span", {class: "lcount", "aria-hidden": "true", text: String(n)}) : null);
  // a press that moves is a drag to a new place in the order; one that does not is a click
  b.addEventListener("pointerdown", e => {
    if (e.button) return;
    // Shift- and Ctrl-click are for choosing layers, not for selecting the words on the page
    if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); const sel = window.getSelection && window.getSelection(); if (sel) sel.removeAllRanges(); }
    dragging = {id: d.id, x: e.clientX, y: e.clientY, moved: false, el: b};
    b.setPointerCapture(e.pointerId);
  });
  b.addEventListener("pointermove", e => {
    if (!dragging || dragging.el !== b) return;
    if (!dragging.moved && Math.hypot(e.clientX - dragging.x, e.clientY - dragging.y) < 8) return;
    dragging.moved = true;
    b.classList.add("dragging");
    const list = $("layerList"), kids = [...list.children], vert = getComputedStyle(list).flexDirection === "column";
    let to = kids.length - 1;
    for (let k = 0; k < kids.length; k++) {
      const r = kids[k].getBoundingClientRect();
      if ((vert ? e.clientY : e.clientX) < (vert ? r.top + r.height / 2 : r.left + r.width / 2)) { to = k; break; }
    }
    dragging.to = to;
    kids.forEach((k, n) => k.classList.toggle("dropbefore", n === to && k !== b));
  });
  const end = e => {
    if (!dragging || dragging.el !== b) return;
    const g = dragging;
    dragging = null;
    b.classList.remove("dragging");
    if (g.moved) {
      const from = S.items.findIndex(x => x.id === g.id);
      if (g.to !== undefined) moveItem(g.id, g.to > from ? g.to - 1 : g.to);
      else render();
    } else if (e.type === "pointerup") {
      // Ctrl-click adds or removes one, Shift-click takes everything in between, a plain click picks one (or lets go of it)
      if (e.ctrlKey || e.metaKey) selectItem(d.id, "add");
      else if (e.shiftKey) selectItem(d.id, "range");
      else selectItem(S.sels.length === 1 && S.sel === d.id ? null : d.id);
    }
  };
  b.addEventListener("pointerup", end);
  b.addEventListener("pointercancel", end);
  b.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectItem(d.id); refocus(d.id); }
    else if ((e.key === "ArrowUp" || e.key === "ArrowLeft") && e.altKey) { e.preventDefault(); moveItem(d.id, i - 1); refocus(d.id); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowRight") && e.altKey) { e.preventDefault(); moveItem(d.id, i + 1); refocus(d.id); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); selectItem(d.id); removeSelected(); }
  });
  return b;
}
function refocus(id) { const el = document.querySelector(`.lthumb[data-id="${id}"]`); if (el) el.focus({preventScroll: true}); }

let trial = null, tryTimer = null;      // an arrangement being tried while the mouse rests on its button
const untry = () => { clearTimeout(tryTimer); tryTimer = null; if (!trial) return; const t = trial; trial = null; t.b.classList.remove("trying"); restore(t.snap); holdHistory(false); render(); };
function render() {
  const strip = $("layerStrip");
  strip.hidden = !S.items.length;
  $("layerList").replaceChildren(...S.items.map(thumb));
  const d = S.sel && itemById(S.sel), i = d ? S.items.indexOf(d) : -1;
  $("lyUp").disabled = !d || i === 0;
  $("lyDown").disabled = !d || i === S.items.length - 1;
  $("lyDel").disabled = false;
  $("lyNew").disabled = !d;
  $("arrCount").textContent = trial ? "trying it: click to keep" : S.sels.length > 1 ? S.sels.length + " layers selected" : S.sels.length ? "1 layer selected" : "nothing selected";
  const tint = d ? leavesOf(d).filter(x => x.kind !== "gcode" && x.kind !== "pause") : [];
  const canColor = tint.length > 0;
  $("lyColor").disabled = !canColor;
  $("lyDot").style.background = canColor && tint[0].layers[0] ? tint[0].layers[0].color : "transparent";
  // show and hide: what the menu's four buttons can do right now
  const real = S.items.filter(x => !isBlank(x)), picked = S.sels.map(itemById).filter(x => x && !isBlank(x));
  $("lyEye").disabled = !real.length;
  $("lyEye").setAttribute("aria-pressed", real.some(x => x.hidden) ? "true" : "false");
  $("lyShow").disabled = !picked.some(x => x.hidden);
  $("lyHide").disabled = !picked.some(x => !x.hidden);
  $("lyShowAll").disabled = !real.some(x => x.hidden);
  $("lyHideAll").disabled = !real.some(x => !x.hidden);
  if (!real.length) { $("lyEyeMenu").hidden = true; $("lyEye").setAttribute("aria-expanded", "false"); }
  $("arrGroup").disabled = S.sels.length < 2;
  $("arrUngroup").disabled = !S.sels.some(id => isGroup(itemById(id)));
  if (!canColor) { $("lySwatches").hidden = true; $("lyColor").setAttribute("aria-expanded", "false"); }
  for (const b of $("lySwatches").children) b.setAttribute("aria-checked", canColor && tint.every(x => x.layers.length === 1 && x.layers[0].color === b.dataset.c) ? "true" : "false");
}

export function initLayers() {
  // let go of the current layer: whatever is made next starts a new one
  // a new blank layer, selected: whatever is drawn or typed next goes on it
  $("lyNew").onclick = () => { addBlankLayer(); emit("new-layer"); toast("New layer"); };
  // ----- show and hide -----
  const eyeMenu = v => { $("lyEyeMenu").hidden = !v; $("lyEye").setAttribute("aria-expanded", v ? "true" : "false"); };
  $("lyEye").onclick = () => eyeMenu($("lyEyeMenu").hidden);
  const vis = (ids, hide, none, one, many) => { const n = setHidden(ids, hide); toast(!n ? none : n === 1 ? one : many.replace("#", n)); };
  $("lyShow").onclick = () => vis(S.sels.slice(), false, "Already shown", "Layer shown", "# layers shown");
  $("lyHide").onclick = () => vis(S.sels.slice(), true, "Already hidden", "Layer hidden: it will not be drawn", "# layers hidden: they will not be drawn");
  $("lyShowAll").onclick = () => vis(null, false, "Every layer is already shown", "Layer shown", "# layers shown");
  $("lyHideAll").onclick = () => vis(null, true, "Every layer is already hidden", "Layer hidden: it will not be drawn", "# layers hidden: they will not be drawn");
  document.addEventListener("pointerdown", e => { if (!$("lyEyeMenu").hidden && !e.target.closest("#lyEyeMenu,#lyEye")) eyeMenu(false); });
  $("lyUp").onclick = () => { const i = S.items.findIndex(d => d.id === S.sel); if (i > 0) moveItem(S.sel, i - 1); };
  $("lyDown").onclick = () => { const i = S.items.findIndex(d => d.id === S.sel); if (i >= 0) moveItem(S.sel, i + 1); };
  // Delete: a press removes the selected layer; pressing and holding asks whether to remove them all
  let held = false, holdTimer = null;
  const del = $("lyDel");
  del.addEventListener("pointerdown", () => {
    held = false;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(async () => {
      held = true;
      if (await confirmBox("Delete all layers?", "Every layer on the paper is removed. Undo brings them back.", "Delete all", "danger")) clearAll();
    }, 650);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) del.addEventListener(ev, () => clearTimeout(holdTimer));
  del.onclick = () => { if (held) { held = false; return; } removeSelected(); };
  // ----- undo and redo: buttons above the paper, and the usual keys -----
  const hsync = () => { const busy = jobActive(); $("undoBtn").disabled = busy || !canUndo(); $("redoBtn").disabled = busy || !canRedo(); };
  const step = (fn, none) => { if (jobActive()) return; untry(); if (!fn()) toast(none); hsync(); };
  $("undoBtn").onclick = () => step(undo, "Nothing to undo");
  $("redoBtn").onclick = () => step(redo, "Nothing to redo");
  on("history", hsync); on("status", hsync);
  hsync();
  document.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== "z" && k !== "y") return;
    if (e.target.closest && e.target.closest("input,textarea,select,dialog,[contenteditable]")) return;     // typing has its own undo
    e.preventDefault();
    if (k === "y" || e.shiftKey) step(redo, "Nothing to redo"); else step(undo, "Nothing to undo");
  });
  // ----- arrange panel -----
  let to = "selection", axis = "x";
  const radio = (box, attr, set) => { for (const b of $(box).children) b.onclick = () => { set(b.dataset[attr]); for (const o of $(box).children) o.setAttribute("aria-checked", o === b ? "true" : "false"); }; };
  radio("arrTo", "to", v => { to = v; });
  radio("arrAxis", "axis", v => { axis = v; $("arrDist").classList.toggle("vert", v === "y"); });     // the pictures turn to match
  const done = (n, need, what) => { if (n < need) toast(need > 1 ? "Select two or more layers first (Ctrl-click or Shift-click)" : "Select a layer first", "err"); else if (what) toast(what); };
  // Pointing at a button with a mouse tries it on the paper; moving away puts things back, a click keeps it.
  const act = (b, run, need, what) => {
    b.onclick = () => {
      clearTimeout(tryTimer); tryTimer = null;
      if (trial && trial.b === b) { trial = null; b.classList.remove("trying"); holdHistory(false); render(); if (what) toast(what); return; }     // already on the paper: keep it
      untry();
      done(run(), need, what);
    };
    b.addEventListener("pointerenter", e => {
      if (e.pointerType !== "mouse" || jobActive()) return;
      untry();
      tryTimer = setTimeout(() => {
        tryTimer = null;
        const snap = snapshot();
        holdHistory(true);
        if (run() < need) { restore(snap); holdHistory(false); return; }
        trial = {b, snap};
        b.classList.add("trying");
        render();
      }, 140);
    });
    b.addEventListener("pointerleave", untry);
  };
  for (const b of $("arrAlign").children) act(b, () => alignItems(b.dataset.al, to), 1);
  for (const b of $("arrDist").children) act(b, () => distributeItems(axis, b.dataset.di), 2);
  act($("arrSameW"), () => matchSize("w"), 2);
  act($("arrSameH"), () => matchSize("h"), 2);
  act($("arrCentre"), () => centreOnPaper(), 1);
  act($("arrDup"), () => duplicateItems(), 1, "Duplicated");
  window.__trying = () => !!trial;
  const group = () => { const k = groupSelected(); if (k) toast(`Grouped ${k} into one`); else toast("Select two or more layers first (Ctrl-click or Shift-click)", "err"); };
  const ungroup = () => { if (ungroupSelected()) toast("Ungrouped"); else toast("Select a group first", "err"); };
  $("arrGroup").onclick = group;
  $("arrUngroup").onclick = ungroup;
  // copy, cut and paste: the usual keys, and buttons. A paste lands below the selected layer.
  // leave the keys alone while typing, or when words on the page (the G-code, the log, the instructions) are selected
  const typing = e => {
    if (e.target.closest && e.target.closest("input,textarea,select,dialog,[contenteditable]")) return true;
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !String(sel)) return false;
    const at = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    return !!(at && at.closest("#panel, .follow, .log"));
  };
  const onScreen = () => ["create", "draw"].includes(document.querySelector(".app").dataset.tab);
  document.addEventListener("copy", e => {
    if (!onScreen() || typing(e) || !S.sels.length) return;
    const t = copyText();
    if (!t) return;
    e.clipboardData.setData("text/plain", t);
    e.preventDefault();
    toast(S.sels.length > 1 ? `Copied ${S.sels.length} layers` : "Copied the layer");
  });
  document.addEventListener("cut", e => {
    if (!onScreen() || typing(e) || !S.sels.length) return;
    const t = copyText();
    if (!t) return;
    e.clipboardData.setData("text/plain", t);
    e.preventDefault();
    removeSelected();
    toast("Cut");
  });
  document.addEventListener("paste", e => {
    if (!onScreen() || typing(e)) return;
    const n = pasteText(e.clipboardData.getData("text/plain")) || pasteText("");
    if (!n) return;
    e.preventDefault();
    toast(n > 1 ? `Pasted ${n} layers` : "Pasted below the selected layer");
  });
  $("arrCopy").onclick = async () => {
    const t = copyText();
    if (!t) return done(0, 1);
    try { await navigator.clipboard.writeText(t); } catch (e) { /* the app's own copy still works */ }
    toast(S.sels.length > 1 ? `Copied ${S.sels.length} layers` : "Copied the layer");
  };
  $("arrPaste").onclick = () => { const n = pasteText(""); if (n) toast(n > 1 ? `Pasted ${n} layers` : "Pasted below the selected layer"); else toast(hasClip() ? "Could not paste that" : "Copy a layer first", "err"); };
  const showArr = v => { $("arrangePanel").hidden = !v; $("lyArrange").setAttribute("aria-expanded", v ? "true" : "false"); if (v) $("arrangePanel").scrollIntoView({block: "nearest"}); else untry(); };
  $("lyArrange").onclick = () => showArr($("arrangePanel").hidden);
  $("arrClose").onclick = () => { showArr(false); $("lyArrange").focus(); };
  // arrow keys nudge the selected layers on the Draw and Upload screens (Shift: 5 mm), Delete removes them, Ctrl+D duplicates
  document.addEventListener("keydown", e => {
    const tab = document.querySelector(".app").dataset.tab;
    if (!S.sels.length || (tab !== "create" && tab !== "draw") || e.altKey) return;
    if (e.target.closest("input,textarea,select,dialog,[role=radio],[role=tab],[contenteditable]")) return;
    const step = e.shiftKey ? 5 : 1, mv = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]}[e.key];
    if (mv && !e.ctrlKey && !e.metaKey) { e.preventDefault(); nudgeItems(mv[0], mv[1]); }
    else if ((e.key === "Delete" || e.key === "Backspace") && !e.target.closest("button")) { e.preventDefault(); removeSelected(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateItems(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") { e.preventDefault(); if (e.shiftKey) ungroup(); else group(); }
  });
  // a pen change goes straight after the selected layer, or at the end
  $("lyPause").onclick = () => {
    const i = S.items.findIndex(d => d.id === S.sel);
    addItem(makePause(), {select: false, at: i >= 0 ? i + 1 : S.items.length});
  };
  $("lyColor").onclick = () => {
    const sw = $("lySwatches");
    sw.hidden = !sw.hidden;
    $("lyColor").setAttribute("aria-expanded", sw.hidden ? "false" : "true");
  };
  $("lySwatches").replaceChildren(...PALETTE.slice(0, 8).map(c => h("button", {type: "button", role: "radio", "aria-checked": "false", "data-c": c,
    "aria-label": colorName(c), title: colorName(c), style: {background: c}, onclick: () => {
      const ds = S.sels.map(itemById).filter(Boolean).flatMap(leavesOf).filter(d => d.kind !== "gcode" && d.kind !== "pause");
      for (const d of ds) { recolor(d, c); d.draft = false; if (d.values && "pen" in d.values) d.values.pen = c; }
      if (ds.length) replan();
    }})));
  on("doc-changed", render);
  on("sel", render);
}
