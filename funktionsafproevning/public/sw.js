// Simpel service worker, så appen også kan åbnes uden net ude på byggepladsen.
// Netværk først (så man altid får nyeste version), ellers den gemte kopi.
// Scope er kun /funktionsafproevning/ – de andre værktøjer berøres ikke.
const CACHE = "gl-fa-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameScope = url.href.startsWith(self.registration.scope);
  const isFont = url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
  if (!sameScope && !isFont) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok || res.type === "opaque") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("./") : undefined) || Response.error()),
      ),
  );
});
