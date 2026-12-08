const cacheName = "mynah-checklists-shell-v5";
const shell = ["./", "./checklists.css?v=5", "./checklists.js?v=5", "./config.js", "./media.js", "./vendor/qrcode.mjs", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"]
  .map((path) => new URL(path, self.registration.scope).href);
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(shell)));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith("mynah-checklists-shell-") && key !== cacheName)
      .map((key) => caches.delete(key)),
  )));
});
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !shell.includes(event.request.url)) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
