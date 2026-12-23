/* Employee PWA: authenticated pages, API data, tokens and photos are never cached. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || request.mode !== "navigate" || url.origin !== self.location.origin ||
      !(url.pathname === "/employee" || url.pathname.startsWith("/employee/"))) return;

  // Only handle top-level employee navigation. All mutations, photos, RSC requests
  // and third-party resources retain their normal network behavior.
  event.respondWith(fetch(request, { cache: "no-store" }).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tidy Rides — Offline</title><style>body{font:16px system-ui;background:#fbfaf6;color:#14231f;padding:24px;max-width:36rem;margin:10vh auto}a{display:inline-block;background:#2f6b4f;color:white;padding:12px 20px;border-radius:8px;text-decoration:none}</style><main><h1>You’re offline</h1><p>Reconnect to view your assigned jobs, update statuses or upload photos. No job details or photos are stored for offline access.</p><a href="/employee">Try again</a></main></html>',
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  )));
});
