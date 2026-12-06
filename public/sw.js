/* MedSupply AI service worker: lets the app open with no connection.
 * Pages: network first, fall back to the last cached copy.
 * Build assets (/_next/static, icons): cache first (their names change with every build).
 * API calls and Supabase traffic are never cached: data sync is handled by the app itself. */
const CACHE = "medsupply-shell-v1";
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.add("/")).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("/", copy)); return res; })
      .catch(() => caches.match("/").then((r) => r || new Response("Offline and not cached yet. Open MedSupply once while online.", { status: 503 }))));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || /\.(svg|png|ico|css|js|woff2?)$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
  }
});
