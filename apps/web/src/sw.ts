/// <reference lib="webworker" />
// Service worker (built by vite-plugin-pwa, strategies: 'injectManifest').
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import {
  AVATAR_CACHE,
  AVATAR_LIMITS,
  MEDIA_CACHE,
  MEDIA_LIMITS,
  deleteUserCaches,
  isAvatarRequest,
  isClearUserCachesMessage,
  isMediaRequest,
  isShareTarget,
  mediaSizePlugin,
  noStorePlugin,
} from './sw-routes';
import { SHARE_PATH, SHARE_QUERY, storeShare } from './pwa/share-target';
import { isStalePush } from './pwa/push-age';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
};

/** Payload sent by the server's PushService (packages/server/src/push). */
interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  /** When the server sent it (ms); older servers leave it out. */
  sentAt?: number;
}

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Contact photos and message files are kept on the device (rules in sw-routes.ts). API JSON is
// never cached here. Only full 200 answers are stored, never one marked no-store.
const keptAnswers = (limits: { maxEntries: number; maxAgeSeconds: number }) => [
  noStorePlugin,
  new CacheableResponsePlugin({ statuses: [200] }),
  new ExpirationPlugin({ ...limits, purgeOnQuotaError: true }),
];
registerRoute(
  ({ url, request }) => isAvatarRequest(url, request, self.location.origin),
  new CacheFirst({ cacheName: AVATAR_CACHE, plugins: keptAnswers(AVATAR_LIMITS) }),
);
registerRoute(
  ({ url, request }) => isMediaRequest(url, request, self.location.origin),
  new CacheFirst({
    cacheName: MEDIA_CACHE,
    plugins: [mediaSizePlugin, ...keptAnswers(MEDIA_LIMITS)],
  }),
);

// Android's share sheet (manifest share_target): keep the shared text and files on this device only,
// then open the app, which asks for the chat (pwa/share-target.ts). Nothing goes to the server here.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (!isShareTarget(url, event.request, self.location.origin, SHARE_PATH)) return;
  event.respondWith(
    (async () => {
      let result = 'ok';
      try {
        await storeShare(self.caches, await event.request.formData(), Date.now());
      } catch {
        result = 'failed';
      }
      return Response.redirect(`${self.location.origin}/?${SHARE_QUERY}=${result}`, 303);
    })(),
  );
});

// Sign-out or another user signing in: the page asks to remove the photos and files.
self.addEventListener('message', (event) => {
  if (isClearUserCachesMessage(event.data)) event.waitUntil(deleteUserCaches(self.caches));
});

// registerType 'autoUpdate': activate new versions immediately.
self.addEventListener('install', () => {
  void self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data: PushPayload;
  try {
    data = (event.data?.json() as PushPayload | undefined) ?? {};
  } catch {
    data = { body: event.data?.text() };
  }
  // A push that waited at the push service (a computer that was off, or a browser just signed in on
  // a new computer) is old news the person has likely read elsewhere: never show it.
  if (isStalePush(data.sentAt, Date.now())) return;
  const title = data.title || 'EzyChat Lite';
  const options: NotificationOptions = {
    body: data.body ?? '',
    tag: data.tag,
    icon: '/icon-192.png',
    // Android draws the badge from its alpha only: a full-colour icon becomes a white square.
    badge: '/badge-96.png',
    data: { url: data.url ?? '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data as { url?: string } | null)?.url ?? '/';
  const target = new URL(raw, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const sameOrigin = windows.filter((c) => new URL(c.url).origin === self.location.origin);
      const existing = sameOrigin.find((c) => c.focused) ?? sameOrigin[0];
      if (existing) {
        await existing.focus();
        if (existing.url !== target) {
          try {
            await existing.navigate(target);
          } catch {
            // navigate() fails for uncontrolled clients; ask the page to route instead.
            existing.postMessage({ type: 'navigate', url: raw });
          }
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
