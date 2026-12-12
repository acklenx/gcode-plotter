// Library screen: drawings saved on this device, and the built-in demos.
import {$, h, icon, toast, on, emit, promptBox, confirmBox, download, debounce} from "./util.js";
import {S} from "./app.js";
import {store} from "./store.js";
import {serialiseAll, deserialiseAll} from "./doc.js";
import {addItem, setItems, loadText, resetHistory} from "./draw.js";
import {thumbnail} from "./paper.js";

function thumbOf() {
  const cv = document.createElement("canvas");
  thumbnail(cv, S.plan ? S.plan.strokes : [], 220);
  try { return cv.toDataURL("image/png"); } catch (e) { return ""; }
}

async function renderProjects() {
  const box = $("projects"), list = await store.list();
  box.replaceChildren(...list.map(p => {
    const img = h("img", {src: p.thumb || "", alt: "", width: 220, height: 220, loading: "lazy"});
    return h("div", {class: "tile"},
      h("button", {type: "button", class: "open", "aria-label": "Open " + p.name, onclick: () => {
        // onto an empty paper this opens the drawing; otherwise its layers join the ones already there
        const items = deserialiseAll(p.data);
        if (!S.items.length) { setItems(items, p.name); S.projectId = p.id; toast("Opened " + p.name); }
        else { for (const d of items) addItem(d, {select: false}); toast(`Added ${p.name} to the drawing`); }
        emit("goto-tab", "draw");
      }},
        img, h("span", {class: "cap"}, p.name, h("span", {class: "sub", text: new Date(p.updated).toLocaleDateString()}))),
      h("button", {type: "button", class: "iconbtn del", "aria-label": "Delete " + p.name, onclick: async () => {
        if (await confirmBox("Delete this drawing?", p.name, "Delete", "danger")) { await store.remove(p.id); renderProjects(); }
      }}, icon("trash")),
      h("button", {type: "button", class: "iconbtn del exp", "aria-label": "Export " + p.name, onclick: () => download(p.name + ".plot.json", JSON.stringify(p), "application/json")}, icon("download")));
  }));
  if (!list.length) box.append(h("span", {class: "empty", text: "Nothing saved yet. Press Save on the Upload screen."}));
}

async function saveCurrent() {
  if (!S.items.length) return;
  const name = await promptBox("Save drawing", "Name", S.name || S.doc.name || "Drawing");
  if (!name) return;
  S.name = name;
  const id = S.projectId || "p" + Date.now().toString(36);
  S.projectId = id;
  try {
    await store.put({id, name, updated: Date.now(), thumb: thumbOf(), data: serialiseAll(S.items, name)});
    toast("Saved on this device", "ok");
    renderProjects();
    emit("settings");
  } catch (e) { toast("Could not save: " + e.message, "err"); }
}

// Keep the drawing in progress, so closing the page or a phone reload loses nothing.
let loaded = false;      // nothing is written until the drawing saved last time has been read back
const saveNow = () => {
  if (!loaded) return;
  if (S.items.length) store.put({id: "autosave", name: S.name, updated: Date.now(), thumb: "", data: serialiseAll(S.items, S.name)}).catch(() => {});
  else store.remove("autosave").catch(() => {});
};
const autosave = debounce(saveNow, 350);

async function renderDemos() {
  const box = $("demos");
  let list = [];
  try { list = await (await fetch("demos/index.json")).json(); } catch (e) { /* none packaged */ }
  box.replaceChildren(...list.map(d => h("div", {class: "tile"},
    h("button", {type: "button", class: "open", "aria-label": "Open demo " + d.name, onclick: async () => {
      try { loadText(await (await fetch("demos/" + d.file)).text(), d.name, true); } catch (e) { toast("Could not load the demo", "err"); }
    }}, h("img", {src: "demos/" + d.file, alt: "", width: 220, height: 220, loading: "lazy"}),
      h("span", {class: "cap"}, d.name, h("span", {class: "sub", text: d.note || ""}))))));
  if (!list.length) box.append(h("span", {class: "empty", text: "No demo drawings are installed."}));
}

export function initLibrary() {
  on("save-doc", saveCurrent);
  $("importProj").onclick = () => $("projFile").click();
  $("projFile").onchange = async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const p = JSON.parse(await f.text());
      if (!p.data || !p.name) throw new Error("not a saved drawing");
      p.id = "p" + Date.now().toString(36);
      p.updated = Date.now();
      await store.put(p);
      renderProjects();
      toast("Imported " + p.name, "ok");
    } catch (err) { toast("Could not import: " + err.message, "err"); }
  };
  let demosShown = false;
  on("tab", name => { if (name === "library") { renderProjects(); if (!demosShown) { demosShown = true; renderDemos(); } } });
  // autosave whenever the plan changes; restore once at start
  let restored = false;
  on("settings", () => {
    if (restored) return;
    restored = true;
    // a tool's untouched preview does not stand in the way of the saved drawing
    store.get("autosave").then(p => { if (p && S.items.every(d => d.draft)) { try { setItems(deserialiseAll(p.data), p.name || ""); } catch (e) { console.warn("could not restore the drawing in progress:", e); } } }).catch(() => {}).finally(() => { resetHistory(); loaded = true; });
  });
  on("doc-changed", autosave);
  document.addEventListener("visibilitychange", () => { if (document.hidden && restored) saveNow(); });
  window.addEventListener("pagehide", () => { if (restored) saveNow(); });
}
