const APP_VERSION = new URL(self.location.href).searchParams.get("v") || "v1";
const APP_CACHE_NAME = `invenio-app-${APP_VERSION}`;
const PANORAMA_CACHE_NAME = "invenio-panoramas-v1";
const APP_SHELL_URL = new URL("./", self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith("invenio-app-") && key !== APP_CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      ),
    ]),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  if (
    requestUrl.pathname.includes("/storage/v1/object/public/panoramas/") &&
    requestUrl.origin !== self.location.origin
  ) {
    event.respondWith(
      caches.open(PANORAMA_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request, { ignoreVary: true });
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }

  if (requestUrl.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(APP_CACHE_NAME);
        const appShell = await cache.match(APP_SHELL_URL);
        if (appShell) return appShell;
        throw new Error("The Invenio Maps app shell is not saved for offline use.");
      }),
    );
    return;
  }

  event.respondWith(
    caches.open(APP_CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request, { ignoreVary: true });
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    }),
  );
});
