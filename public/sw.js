const CACHE_NAME = "kr40-static-shell-v0-1";
const OFFLINE_FALLBACK = "/offline.html";
const SAFE_SHELL = [
  OFFLINE_FALLBACK,
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
];

function isNeverCachePath(pathname) {
  return pathname === "/mcp" || pathname.startsWith("/mcp/") || pathname === "/api" || pathname.startsWith("/api/");
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SAFE_SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method !== "GET" ||
    request.headers.has("Authorization") ||
    url.origin !== self.location.origin ||
    isNeverCachePath(url.pathname)
  ) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request, { cache: "no-store" }).catch(() => caches.match(OFFLINE_FALLBACK)),
    );
    return;
  }

  const safeStaticAsset =
    url.pathname.startsWith("/_next/static/") ||
    SAFE_SHELL.includes(url.pathname);
  if (!safeStaticAsset) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          const cacheControl = response.headers.get("Cache-Control") ?? "";
          if (response.ok && !/no-store|private/i.test(cacheControl)) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached || Response.error());

      return cached || network;
    }),
  );
});
