const cacheName = "mynah-checklists-shell-v10";
const shell = ["./", "./checklists.css?v=8", "./checklists.js?v=10", "./config.js", "./media.js?v=10", "./hands-free.js?v=10", "./wake-audio.js", "./vendor/qrcode.mjs", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"]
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
