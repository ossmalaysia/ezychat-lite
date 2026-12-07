// @vitest-environment node
// Node, not jsdom: the real File, FormData and Response, as in the service worker.
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_SHARE_FILES,
  MAX_SHARE_TEXT,
  SHARE_CACHE,
  SHARE_MAX_AGE_MS,
  clearShare,
  dropHandedShare,
  handShare,
  onHandShare,
  parseShareMeta,
  readShare,
  shareFiles,
  shareText,
  storeShare,
  takeShare as takeShareOf,
} from './share-target';
import { USER_CACHE_PREFIXES } from '../sw-routes';

/** The few Cache API calls share-target.ts uses, in memory. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (request: RequestInfo | URL) =>
    typeof request === 'string' ? request : request instanceof URL ? request.href : request.url;
  const storage = {
    stores,
    has: (name: string) => Promise.resolve(stores.has(name)),
    delete: (name: string) => Promise.resolve(stores.delete(name)),
    open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return Promise.resolve({
        async put(request: RequestInfo | URL, response: Response) {
          store.set(
            key(request),
            new Response(await response.arrayBuffer(), { headers: response.headers }),
          );
        },
        match: (request: RequestInfo | URL) => Promise.resolve(store.get(key(request))?.clone()),
      });
    },
  };
  return storage as unknown as CacheStorage & { stores: typeof stores };
}

describe('share text and files', () => {
  it('builds one draft text from title, text and link', () => {
    expect(
      shareText({ text: 'Look https://x.test/a', url: 'https://x.test/a', title: 'Page' }),
    ).toBe('Look https://x.test/a');
    expect(shareText({ text: 'Look', url: 'https://x.test/a' })).toBe('Look\nhttps://x.test/a');
    expect(shareText({ url: 'https://x.test/a', title: 'Page' })).toBe('https://x.test/a');
    expect(shareText({ title: 'Only a subject' })).toBe('Only a subject');
    expect(shareText({ text: '  one\r\ntwo  ' })).toBe('one\ntwo');
    expect(shareText({})).toBe('');
    expect(shareText({ text: 'a'.repeat(5000) })).toHaveLength(MAX_SHARE_TEXT);
  });

  it('keeps only real, non-empty files, at most ten', () => {
    const file = (name: string) => new File(['x'], name, { type: 'image/png' });
    expect(
      shareFiles(['text', new File([], 'empty.png'), file('a.png')]).map((f) => f.name),
    ).toEqual(['a.png']);
    expect(shareFiles(Array.from({ length: 14 }, (_, i) => file(`${i}.png`)))).toHaveLength(
      MAX_SHARE_FILES,
    );
  });

  it('checks the stored record; broken or old records count as none', () => {
    const now = 1_000_000_000;
    const ok = JSON.stringify({
      at: now,
      text: 'hi',
      files: [{ name: 'a.png', type: 'image/png' }],
    });
    expect(parseShareMeta(ok, now + 1000)?.files).toEqual([{ name: 'a.png', type: 'image/png' }]);
    expect(parseShareMeta(ok, now + SHARE_MAX_AGE_MS + 1)).toBeNull();
    expect(parseShareMeta(ok, now - 120_000)).toBeNull();
    expect(parseShareMeta(null, now)).toBeNull();
    expect(parseShareMeta('{', now)).toBeNull();
    expect(parseShareMeta(JSON.stringify({ at: now, text: 1, files: [] }), now)).toBeNull();
    expect(
      parseShareMeta(JSON.stringify({ at: now, text: '', files: [{ name: 1 }] }), now),
    ).toBeNull();
  });
});

describe('share on the device', () => {
  it('is removed at sign-out with the other per-user caches', () => {
    expect(USER_CACHE_PREFIXES.some((prefix) => SHARE_CACHE.startsWith(prefix))).toBe(true);
  });

  it('keeps what Android posts and reads it back as files and text', async () => {
    const caches = fakeCaches();
    const now = Date.now();
    const form = new FormData();
    form.set('title', 'Quote');
    form.set('text', 'Please check');
    form.set('url', 'https://x.test/q');
    form.append('files', new File(['%PDF-1.4'], 'quote.pdf', { type: 'application/pdf' }));
    form.append('files', new File(['png'], 'photo.png', { type: 'image/png' }));
    await storeShare(caches, form, now);
    const found = await readShare(caches, now + 1000);
    expect(found?.text).toBe('Please check\nhttps://x.test/q');
    expect(found?.files.map((f) => [f.name, f.type, f.size])).toEqual([
      ['quote.pdf', 'application/pdf', 8],
      ['photo.png', 'image/png', 3],
    ]);
    expect(await found?.files[0]?.text()).toBe('%PDF-1.4');
    // A new share replaces the old one completely.
    const next = new FormData();
    next.set('text', 'second');
    await storeShare(caches, next, now);
    expect(await readShare(caches, now)).toEqual({ text: 'second', files: [] });
    await clearShare(caches);
    expect(await readShare(caches, now)).toBeNull();
    expect(caches.stores.size).toBe(0);
  });

  it('removes an old, empty or half-stored share instead of showing it', async () => {
    const caches = fakeCaches();
    const now = Date.now();
    const form = new FormData();
    form.append('files', new File(['x'], 'a.png', { type: 'image/png' }));
    await storeShare(caches, form, now);
    expect(await readShare(caches, now + SHARE_MAX_AGE_MS + 1)).toBeNull();
    expect(caches.stores.has(SHARE_CACHE)).toBe(false);
    await storeShare(caches, new FormData(), now);
    expect(await readShare(caches, now)).toBeNull();
    await storeShare(caches, form, now);
    caches.stores.get(SHARE_CACHE)!.delete('/__share/file/0');
    expect(await readShare(caches, now)).toBeNull();
    await expect(clearShare(undefined)).resolves.toBeUndefined();
  });
});

describe('hand-off to the chosen chat', () => {
  it('gives the share once to that chat only, and tells an open composer', () => {
    const pending = { text: 'hi', files: [] };
    const listener = vi.fn();
    const stop = onHandShare(listener);
    handShare('c1', pending);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(takeShareOf('c2')).toBeNull();
    expect(takeShareOf('c1')).toBe(pending);
    expect(takeShareOf('c1')).toBeNull();
    stop();
    handShare('c1', pending);
    expect(listener).toHaveBeenCalledTimes(1);
    dropHandedShare();
    expect(takeShareOf('c1')).toBeNull();
  });
});
