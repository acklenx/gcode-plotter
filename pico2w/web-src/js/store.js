// Saved drawings, kept in the browser (IndexedDB, with localStorage as a fallback).
const DB = "plotter", STORE = "projects";
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("no indexedDB"));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, {keyPath: "id"});
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}
function tx(mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = t.onabort = () => reject(t.error);
  }));
}
// localStorage fallback (private windows, old browsers): fewer and smaller drawings fit
const ls = {
  all() { try { return JSON.parse(localStorage.getItem("plotter.projects") || "[]"); } catch (e) { return []; } },
  write(list) { localStorage.setItem("plotter.projects", JSON.stringify(list)); },
};

export const store = {
  async list() {
    let items;
    try { items = await tx("readonly", s => s.getAll()); } catch (e) { items = ls.all(); }
    return items.filter(p => p.id !== "autosave").sort((a, b) => b.updated - a.updated);
  },
  async get(id) {
    try { return await tx("readonly", s => s.get(id)); } catch (e) { return ls.all().find(p => p.id === id); }
  },
  async put(project) {
    try { await tx("readwrite", s => s.put(project)); }
    catch (e) { const list = ls.all().filter(p => p.id !== project.id); list.push(project); ls.write(list); }
  },
  async remove(id) {
    try { await tx("readwrite", s => s.delete(id)); } catch (e) { ls.write(ls.all().filter(p => p.id !== id)); }
  },
};
