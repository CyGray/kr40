const CACHE_NAME = "kr40-static-shell-v1";
const CACHE_PREFIX = "kr40-static-shell-";
const OFFLINE_FALLBACK = "/offline.html";
const OFFLINE_REFERENCE = "/conference-reference.html";
const SAFE_SHELL = [
  OFFLINE_FALLBACK,
  OFFLINE_REFERENCE,
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
];

function isNeverCachePath(pathname) {
  return (
    pathname === "/mcp" ||
    pathname.startsWith("/mcp/") ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    pathname === "/oauth" ||
    pathname.startsWith("/oauth/") ||
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/logout" ||
    pathname.startsWith("/logout/") ||
    pathname === "/token" ||
    pathname.startsWith("/token/")
  );
}

function isSafeShellPath(pathname) {
  return SAFE_SHELL.includes(pathname);
}

function isSafeRequest(request, url) {
  return (
    request.method === "GET" &&
    !request.headers.has("Authorization") &&
    !request.headers.has("Cookie") &&
    url.origin === self.location.origin &&
    url.search === "" &&
    url.username === "" &&
    url.password === "" &&
    !isNeverCachePath(url.pathname)
  );
}

function hasPrivateCacheDirective(headers) {
  const cacheControl = headers.get("Cache-Control") ?? "";
  return /\b(?:private|no-store)\b/i.test(cacheControl);
}

function isCacheableResponse(response) {
  return (
    response.ok &&
    !hasPrivateCacheDirective(response.headers) &&
    !response.headers.has("Set-Cookie") &&
    !/\bauthorization\b|\bcookie\b/i.test(response.headers.get("Vary") ?? "")
  );
}

async function precacheSafeShell() {
  const cache = await caches.open(CACHE_NAME);

  await Promise.all(
    SAFE_SHELL.map(async (pathname) => {
      try {
        const response = await fetch(new Request(pathname, { cache: "no-store", credentials: "omit" }));
        if (isCacheableResponse(response)) {
          await cache.put(pathname, response);
        }
      } catch {
        // One optional static asset must not prevent service-worker installation.
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheSafeShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (!isSafeRequest(request, url)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request, { cache: "no-store" })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match(OFFLINE_FALLBACK)),
        )
        .then((response) => response || Response.error()),
    );
    return;
  }

  // Only explicit shell assets/reference may enter this cache. No API, MCP, or app data.
  if (!isSafeShellPath(url.pathname)) return;

  event.respondWith(
    caches.match(request).then((cached) =>
      fetch(request, { cache: "no-store" })
        .then((response) => {
          if (isCacheableResponse(response)) {
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, response.clone()))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() => cached || Response.error()),
    ),
  );
});
