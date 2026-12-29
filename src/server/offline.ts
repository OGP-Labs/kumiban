// SPDX-License-Identifier: FSL-1.1-MIT
// The installed app's offline page (SPEC "Installable app"): /offline, and the service worker /sw.js that shows it
// when a page can't load without a connection. The worker caches only this page; it never caches board data or the API.
// 1.25.0: the worker also shows push notifications and opens their link on tap.
import { cardPage } from "./card-page.ts";

let page: string | null = null;
// fontsCss: the built fonts stylesheet (assets/fonts-*.css). Its files are immutable and were cached by the browser when
// the app loaded, so Inter shows offline too; without it the page falls back to the system font.
export function offlineHtml(fontsCss: string | null = null) {
  // the prototype's offline page (sysBody('offline')): the sign-in card (src/server/card-page.ts) with the wifi-off icon,
  // heading, text, Try again and small print; it reloads on Try again or when back online
  return (page ??= cardPage({
    title: "You’re offline",
    fontsCss,
    inner: `<span class="aico" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01"/><path d="M3 3l18 18"/></svg></span>
<h1>You’re offline</h1>
<p class="asub">Kumiban needs a connection to load your boards. It reconnects by itself as soon as you’re back online; anything you were typing is still here.</p>
<button type="button" class="btn" id="again">Try again</button>
<p class="sample">Your agents keep working while you’re away. Their questions wait in Decisions.</p>`,
    script: `document.getElementById("again").onclick=()=>location.reload();
addEventListener("online",()=>location.reload());`,
  }));
}

// navigations that fail without a connection get the cached offline page; nothing else is touched or cached.
// 1.25.0 (SPEC §6.4 "Push"): a push is shown as a notification (title, body, tag: a later one with the same tag replaces
// it); tapping it opens its link, only on this origin, in an open Kumiban window, else a new one.
export const SERVICE_WORKER = `const C = "kumiban-offline-v3"; // bump when the offline page changes, so installed apps fetch the new one
self.addEventListener("install", (e) => { e.waitUntil(caches.open(C).then((c) => c.add("/offline")).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => caches.open(C).then((c) => c.match("/offline")).then((r) => r || Response.error())));
});
const here = (u) => { try { const x = new URL(u, self.location.origin); return x.origin === self.location.origin ? x.href : null; } catch (_) { return null; } };
const str = (v) => (typeof v === "string" ? v : "");
self.addEventListener("push", (e) => {
  let p = {};
  try { p = (e.data && e.data.json()) || {}; } catch (_) { p = {}; }
  const tag = str(p.tag).slice(0, 100);
  e.waitUntil(self.registration.showNotification(str(p.title) || "Kumiban", { body: str(p.body), icon: "/icons/icon-192.png", badge: "/icons/badge-96.png", data: { url: here(str(p.url)) || here("/app") }, ...(tag ? { tag, renotify: true } : {}) }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = here(str(e.notification.data && e.notification.data.url)) || here("/app");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    const w = ws.find((c) => here(c.url));
    if (!w) return self.clients.openWindow(url);
    return w.focus().then((f) => (f || w).navigate(url)).catch(() => self.clients.openWindow(url));
  }));
});
`;
