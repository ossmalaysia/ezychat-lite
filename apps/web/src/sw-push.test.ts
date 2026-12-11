// The service worker's push handler (sw.ts): a fresh push shows a notification; one that waited at
// the push service (a computer that was off, a browser just signed in on a new computer) shows nothing.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('workbox-precaching', () => ({
  cleanupOutdatedCaches: vi.fn(),
  precacheAndRoute: vi.fn(),
}));
vi.mock('workbox-routing', () => ({ registerRoute: vi.fn() }));
vi.mock('workbox-strategies', () => ({ CacheFirst: vi.fn() }));
vi.mock('workbox-expiration', () => ({ ExpirationPlugin: vi.fn() }));
vi.mock('workbox-cacheable-response', () => ({ CacheableResponsePlugin: vi.fn() }));

type Handler = (event: unknown) => void;
const handlers = new Map<string, Handler>();
const showNotification = vi.fn(async () => undefined);
const original = globalThis.self;

beforeAll(async () => {
  Object.defineProperty(globalThis, 'self', {
    configurable: true,
    value: {
      __WB_MANIFEST: [],
      location: { origin: 'https://inbox.example' },
      registration: { showNotification },
      addEventListener: (name: string, handler: Handler) => handlers.set(name, handler),
    },
  });
  await import('./sw');
});
afterAll(() => {
  Object.defineProperty(globalThis, 'self', { configurable: true, value: original });
});

function push(data: Record<string, unknown>): Promise<unknown>[] {
  const waits: Promise<unknown>[] = [];
  handlers.get('push')!({
    data: { json: () => data, text: () => JSON.stringify(data) },
    waitUntil: (p: Promise<unknown>) => waits.push(p),
  });
  return waits;
}

describe('service worker push', () => {
  it('shows a push sent just now', () => {
    showNotification.mockClear();
    const waits = push({
      title: 'Ann',
      body: 'Is the order ready?',
      tag: 'chat:a',
      sentAt: Date.now(),
    });
    expect(waits).toHaveLength(1);
    expect(showNotification).toHaveBeenCalledWith(
      'Ann',
      expect.objectContaining({ body: 'Is the order ready?', tag: 'chat:a' }),
    );
  });

  it('drops a push that waited hours for this computer', () => {
    showNotification.mockClear();
    const waits = push({ title: 'Old Ben', body: 'hi', sentAt: Date.now() - 3 * 60 * 60_000 });
    expect(waits).toHaveLength(0);
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('still shows a push from an older server without a time', () => {
    showNotification.mockClear();
    push({ title: 'Cara', body: 'hello' });
    expect(showNotification).toHaveBeenCalledTimes(1);
  });
});
