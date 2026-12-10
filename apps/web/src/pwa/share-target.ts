/**
 * Share to EzyChat from a phone (owner request 2026-12-07). The manifest's `share_target` makes the installed app a
 * target in Android's share sheet: Android POSTs the shared text, link and files to SHARE_PATH. The app-shell worker
 * (sw.ts) stores them in SHARE_CACHE on this device and sends the page to `/?share=ok`; the inbox (inbox/ShareDialog.tsx) then
 * asks which chat, and the chat's composer receives the files and text as a draft. Nothing is sent until the person
 * presses Send, so every normal check (file limits, reply window, access) still applies.
 * iOS has no share target for installed web apps (WebKit bug 194593): there the app does not appear in the sheet.
 *
 * Ported from EzyChat Cloud apps/customer/share-target.ts. Used by the worker and the page: Cache API only (no DOM, no
 * React). The cache name starts with a USER_CACHE_PREFIXES entry (sw-routes.ts), so sign-out removes it.
 */
export const SHARE_PATH = '/share';
/** The query the worker's redirect adds: `ok` = a share is waiting, `failed` = it could not be stored. */
export const SHARE_QUERY = 'share';
export const SHARE_CACHE = 'ezy-share-v1';
const META_PATH = '/__share/meta';
const filePath = (index: number) => '/__share/file/' + index;
/** The composer takes at most 10 files. */
export const MAX_SHARE_FILES = 10;
/** The composer keeps a draft of at most 3,000 characters. */
export const MAX_SHARE_TEXT = 3000;
/** A share older than this is ignored and removed (a share the person never finished). */
export const SHARE_MAX_AGE_MS = 30 * 60 * 1000;

export interface SharedFields {
  title?: string | null;
  text?: string | null;
  url?: string | null;
}
export interface PendingShare {
  text: string;
  files: File[];
}
interface ShareMeta {
  at: number;
  text: string;
  files: { name: string; type: string }[];
}

const clean = (value: string | null | undefined) => (value ?? '').replace(/\r\n?/g, '\n').trim();

/** One draft text from what the other app sent. Android apps differ: many put the link in `text`, some in `url`,
 * some send only a `title` (subject). The link is added only when the text does not already hold it, and the title
 * is used only when there is nothing else. */
export function shareText(fields: SharedFields): string {
  const text = clean(fields.text),
    url = clean(fields.url),
    title = clean(fields.title);
  const parts = [text];
  if (url && !text.includes(url)) parts.push(url);
  let joined = parts.filter(Boolean).join('\n');
  if (!joined) joined = title;
  return joined.slice(0, MAX_SHARE_TEXT);
}

/** Only real files with bytes, at most MAX_SHARE_FILES. */
export function shareFiles(values: readonly unknown[]): File[] {
  return values
    .filter(
      (value): value is File =>
        typeof File !== 'undefined' && value instanceof File && value.size > 0,
    )
    .slice(0, MAX_SHARE_FILES);
}

/** The meta record read back from the cache; anything malformed or too old counts as none. */
export function parseShareMeta(raw: string | null, now: number): ShareMeta | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ShareMeta>;
    if (
      typeof value?.at !== 'number' ||
      typeof value.text !== 'string' ||
      !Array.isArray(value.files)
    )
      return null;
    if (value.at > now + 60_000 || now - value.at > SHARE_MAX_AGE_MS) return null;
    const files = value.files
      .slice(0, MAX_SHARE_FILES)
      .filter((file) => typeof file?.name === 'string' && typeof file.type === 'string');
    if (files.length !== value.files.length) return null;
    return { at: value.at, text: value.text.slice(0, MAX_SHARE_TEXT), files };
  } catch {
    return null;
  }
}

/** Replace any earlier share with this one (worker side). */
export async function storeShare(
  cacheStorage: CacheStorage,
  form: FormData,
  now: number,
): Promise<void> {
  await cacheStorage.delete(SHARE_CACHE);
  const cache = await cacheStorage.open(SHARE_CACHE);
  const files = shareFiles(form.getAll('files'));
  const text = shareText({
    title: form.get('title') as string | null,
    text: form.get('text') as string | null,
    url: form.get('url') as string | null,
  });
  for (const [index, file] of files.entries())
    await cache.put(
      filePath(index),
      new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream' } }),
    );
  const meta: ShareMeta = {
    at: now,
    text,
    files: files.map((file) => ({
      name: file.name || 'file',
      type: file.type || 'application/octet-stream',
    })),
  };
  await cache.put(
    META_PATH,
    new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }),
  );
}

/** The waiting share, or null (page side). A share that is too old or broken is removed. */
export async function readShare(
  cacheStorage: CacheStorage,
  now: number,
): Promise<PendingShare | null> {
  if (!(await cacheStorage.has(SHARE_CACHE))) return null;
  const cache = await cacheStorage.open(SHARE_CACHE);
  const meta = parseShareMeta((await (await cache.match(META_PATH))?.text()) ?? null, now);
  if (!meta) {
    await clearShare(cacheStorage);
    return null;
  }
  const files: File[] = [];
  for (const [index, info] of meta.files.entries()) {
    const stored = await cache.match(filePath(index));
    if (!stored) {
      await clearShare(cacheStorage);
      return null;
    }
    files.push(new File([await stored.blob()], info.name, { type: info.type }));
  }
  if (!meta.text && !files.length) {
    await clearShare(cacheStorage);
    return null;
  }
  return { text: meta.text, files };
}

/** Remove the waiting share from this device (after it reached a chat, on Cancel and at sign-out). */
export async function clearShare(cacheStorage: CacheStorage | undefined): Promise<void> {
  await cacheStorage?.delete(SHARE_CACHE).catch(() => false);
}

/** In-memory hand-off from the chat picker to the composer of the chosen chat. */
let handed: { chatId: string; share: PendingShare } | null = null;
const listeners = new Set<() => void>();
/** Hand the share to the composer of `chatId`; an open composer of that chat takes it at once. */
export function handShare(chatId: string, share: PendingShare): void {
  handed = { chatId, share };
  for (const listener of [...listeners]) listener();
}
/** Called after each hand-off (the chosen chat may already be open). Returns the unsubscribe. */
export function onHandShare(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** The share for this chat, once; another chat gets nothing. */
export function takeShare(chatId: string): PendingShare | null {
  if (handed?.chatId !== chatId) return null;
  const share = handed.share;
  handed = null;
  return share;
}
export function dropHandedShare(): void {
  handed = null;
}
