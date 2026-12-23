// Offline cache for the hosted (HTTPS) copy of the app. The plotter's own
// plain-HTTP page never registers this.
const CACHE = "plotter-0a9038edc4";
const FILES = ["./", "app.h-12bceb3e.js", "app.h-f706cfd1.css", "demos/butterfly.svg", "demos/circuit-board.svg", "demos/city-at-night.svg", "demos/compass-rose.svg", "demos/contour-map.svg", "demos/eagle-globe-and-anchor.svg", "demos/fish.svg", "demos/five-rings.svg", "demos/flowers.svg", "demos/guilloche.svg", "demos/heart.svg", "demos/hearts-in-hearts.svg", "demos/hilbert-curve.svg", "demos/house-and-tree.svg", "demos/index.json", "demos/lace-heart.svg", "demos/maker-lab-kids-logo.svg", "demos/maker-lab-kids.svg", "demos/mandala.svg", "demos/maze.svg", "demos/mountains.svg", "demos/rainbow.svg", "demos/robot.svg", "demos/rocket.svg", "demos/sailboat.svg", "demos/smiley.svg", "demos/snowflakes.svg", "demos/solar-system.svg", "demos/spirograph.svg", "fonts/jetbrains-mono.h-83c005d4.woff2", "fonts/space-grotesk.h-06408904.woff2", "icons/icon-180.h-5f95713b.png", "icons/icon-192.h-9effb2e8.png", "icons/icon-512.h-e2a7be62.png", "icons/icon-maskable.h-79d94c3c.png", "icons/icon.h-954d3168.svg", "manifest.webmanifest", "wiring-flat.h-ec51271b.svg", "wiring.h-d13e043d.svg"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/api/")) return;
  // lettering styles are not fetched up front: each is kept the first time it is used
  const keep = url.pathname.includes("/letters/");
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(hit => hit || fetch(e.request).then(r => {
    if (keep && r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  })));
});
