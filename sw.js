/* FGTA Ladder service worker.
 *
 * Goal: make the installed app behave like the website — every time it's
 * opened it shows whatever is currently deployed, not a stale cached copy —
 * while still working offline as a fallback. So navigations are
 * network-first, and the cache only exists as a fallback + an offline shell.
 *
 * Bump VERSION on deploys that change what's precached; it's what forces old
 * caches to be dropped on activate.
 */
const VERSION = "2027-01c";
const CACHE = `fgta-shell-${VERSION}`;
const SHELL_URLS = [
  /* "/" only, not "/index.html": Cloudflare Pages answers /index.html with a
     redirect to /, and a cached redirected response cannot be served for a
     navigation — the offline shell would fail exactly when it is needed. */
  "/",
  "/css/app.css",
  "/js/config.js",
  "/js/engine.js",
  "/js/app.js",
  "/js/cutout.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  /* The scoreboard video export loads whichever of these its codec needs, the
     first time it runs — which is often at a court, on the one phone that
     filmed the match, with no signal. They are precached rather than left to
     the cache-on-first-fetch branch below so that first time doesn't have to
     be online. ~60KB the pair. See vendor/README.md. */
  "/vendor/mp4-muxer.min.js",
  "/vendor/webm-muxer.min.js",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // cross-origin (Supabase, fonts, YouTube) - not our job

  /* The Netlify functions are live answers, not shell assets, and they were
     landing in the shell cache: an /api/youtube response sat there next to
     the icons, matchable by the cache-first branch below and never dropped
     until the next VERSION bump. "What is live on the channel right now" is
     the one answer that must never come out of a cache the app cannot see
     the age of. Let it go straight to the network, where the function's own
     cache headers, its stale-answer fallback and the CDN already do the
     right thing. */
  if (url.pathname.startsWith("/api/")) return;

  const isNavigation = req.mode === "navigate" || req.destination === "document";

  if (isNavigation) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then((res) => res || caches.match("/")))
    );
    return;
  }

  // Same-origin static assets (icons, manifest): serve from cache instantly,
  // refresh the cache in the background so the next load is current.
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
