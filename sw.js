// Offline support + background reminders.
const CACHE = "gadwal-v7";
const DATA = "gadwal-data";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png", "icons/maskable-512.png", "icons/logo.svg", "icons/favicon-32.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== DATA).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// App files: network first so updates show at once; the cache is only the offline fallback.
// Fonts and other cross-origin files: cache first.
function networkFirst(req) {
  return new Promise(resolve => {
    let done = false;
    const fallback = () => caches.match(req, { ignoreSearch: true }).then(hit => hit || (req.mode === "navigate" ? caches.match("index.html") : undefined));
    const timer = setTimeout(() => { fallback().then(hit => { if (hit && !done) { done = true; resolve(hit); } }); }, 4000);
    fetch(req, { cache: "no-cache" }).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      clearTimeout(timer); if (!done) { done = true; resolve(res); }
    }).catch(() => { clearTimeout(timer); fallback().then(hit => { if (!done) { done = true; resolve(hit || Response.error()); } }); });
  });
}
function cacheFirst(req) {
  return caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res && (res.ok || res.type === "opaque")) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }));
}
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const sameOrigin = new URL(req.url).origin === self.location.origin;
  e.respondWith(sameOrigin ? networkFirst(req) : cacheFirst(req));
});

// Reminders the page saved for the service worker (see syncReminders in index.html).
async function readJSON(name, fallback) {
  try { const c = await caches.open(DATA); const r = await c.match(name); return r ? await r.json() : fallback; } catch (e) { return fallback; }
}
async function writeJSON(name, data) {
  const c = await caches.open(DATA);
  await c.put(name, new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } }));
}
async function fireDue() {
  const data = await readJSON("reminders.json", null);
  if (!data || !data.on) return;
  const swFired = await readJSON("sw-fired.json", []);
  const done = new Set([...(data.fired || []), ...swFired]);
  const now = Date.now(), fresh = [];
  for (const r of data.list || []) {
    // Periodic sync wakes rarely, so also announce reminders that fall within the next hour.
    if (r.at <= now + 3600000 && now < r.until && !done.has(r.id)) {
      await self.registration.showNotification(r.title, { body: r.body, tag: r.id, icon: "icons/icon-192.png", badge: "icons/icon-192.png", lang: "ar", dir: "rtl", data: { url: "./#today" } });
      fresh.push(r.id);
    }
  }
  if (fresh.length) {
    await writeJSON("sw-fired.json", [...swFired, ...fresh].slice(-300));
    const cl = await self.clients.matchAll({ includeUncontrolled: true });
    cl.forEach(c => c.postMessage({ type: "fired", ids: fresh }));
  }
}
self.addEventListener("periodicsync", e => { if (e.tag === "gadwal-reminders") e.waitUntil(fireDue()); });
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) { if ("focus" in c) return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
