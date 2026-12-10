// Share to EzyChat from a phone (pwa/share-target.ts; ported from EzyChat Cloud
// apps/customer/inbox/share-picker.tsx). Android's share sheet opened the app with ?share=ok|failed:
// pick one chat, and its reply box gets the shared files and text. Nothing is sent from here.
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Loader2, Search, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { Chat } from '@ezychat/shared';
import { Banner, EmptyState, ResponsiveDialog } from '@/components/app';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useChats, useInboxes } from '../api/queries';
import { encodeJid } from '../lib/jid';
import {
  SHARE_QUERY,
  clearShare,
  handShare,
  readShare,
  type PendingShare,
} from '../pwa/share-target';
import { ChatAvatar } from './ChatAvatar';
import { InboxChip } from './InboxChip';
import { chatTitle } from './chat-title';

const LIST_MAX = 50;

/** Counts of what was shared, for the dialog's description. */
export function shareCounts(share: PendingShare): { photos: number; files: number; text: boolean } {
  const photos = share.files.filter((f) => f.type.startsWith('image/')).length;
  return { photos, files: share.files.length - photos, text: share.text.length > 0 };
}

/** Opens the picker when the address carries ?share=; mounted once on the inbox page. */
export function ShareHost() {
  const { t } = useTranslation('inbox');
  const location = useLocation();
  const navigate = useNavigate();
  const [share, setShare] = useState<PendingShare | null>(null);
  const result = new URLSearchParams(location.search).get(SHARE_QUERY);

  // Removing the query re-renders without it, so the read must outlive this effect: only an unmount
  // of the host drops its answer.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!result) return;
    // Drop the query so a reload or Back does not ask again.
    const params = new URLSearchParams(location.search);
    params.delete(SHARE_QUERY);
    const search = params.toString();
    navigate(
      { pathname: location.pathname, search: search ? `?${search}` : '' },
      { replace: true },
    );
    const failed = () => {
      if (mounted.current) toast.error(t('share.failed'));
    };
    if (result !== 'ok' || typeof caches === 'undefined') {
      failed();
      return;
    }
    readShare(caches, Date.now()).then((found) => {
      if (!mounted.current) return;
      if (found) setShare(found);
      else failed();
    }, failed);
  }, [result, location.pathname, location.search, navigate, t]);

  if (!share) return null;
  const close = () => {
    setShare(null);
    void clearShare(globalThis.caches);
  };
  return (
    <ShareDialog
      share={share}
      onCancel={close}
      onPick={(jid) => {
        handShare(jid, share);
        close();
        navigate(`/chats/${encodeJid(jid)}`);
      }}
    />
  );
}

export function ShareDialog({
  share,
  onPick,
  onCancel,
}: Readonly<{ share: PendingShare; onPick(jid: string): void; onCancel(): void }>) {
  const { t } = useTranslation('inbox');
  const [query, setQuery] = useState('');
  const search = useDeferredValue(query);
  const q = useChats({ assigned: 'any', q: search });
  const { data: inboxData } = useInboxes();
  const inboxes = useMemo(
    () => new Map((inboxData?.inboxes ?? []).map((i) => [i.id, i])),
    [inboxData],
  );
  const multiInbox = (inboxData?.inboxes ?? []).filter((i) => !i.removed).length > 1;
  const chats = useMemo(() => {
    const seen = new Set<string>();
    const out: Chat[] = [];
    for (const p of q.data?.pages ?? [])
      for (const c of p.chats) {
        // A removed inbox's chats are read only: nothing can be sent into them.
        if (seen.has(c.jid) || inboxes.get(c.inboxId)?.removed) continue;
        seen.add(c.jid);
        out.push(c);
      }
    return out.slice(0, LIST_MAX);
  }, [q.data, inboxes]);
  const counts = shareCounts(share);
  const what = [
    counts.photos ? t('share.photos', { count: counts.photos }) : '',
    counts.files ? t('share.files', { count: counts.files }) : '',
  ].filter(Boolean);
  const summary = what.length
    ? counts.text
      ? t('share.withText', { items: what.join(', ') })
      : what.join(', ')
    : t('share.textOnly');

  return (
    <ResponsiveDialog
      open
      onOpenChange={(next) => !next && onCancel()}
      title={t('share.title')}
      description={t('share.description', { what: summary })}
      footer={
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('share.cancel')}
        </Button>
      }
    >
      <div className="flex min-w-0 flex-col gap-3 pb-1" data-testid="share-dialog">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            autoComplete="off"
            aria-label={t('share.search')}
            placeholder={t('share.search')}
            className="h-11 pl-9 text-base md:h-9 md:text-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="share-search"
          />
        </div>
        <ul
          className="-mx-1 max-h-[45dvh] min-h-0 overflow-y-auto sm:max-h-80"
          aria-label={t('share.listLabel')}
          data-testid="share-list"
        >
          {q.isPending ? (
            <li className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {t('share.loading')}
            </li>
          ) : q.isError ? (
            <li>
              <Banner tone="danger" title={t('share.loadFailed')} />
            </li>
          ) : chats.length === 0 ? (
            <li>
              <EmptyState
                title={t('share.emptyTitle')}
                description={search ? t('share.emptyQuery') : t('share.emptyNone')}
              />
            </li>
          ) : (
            chats.map((c) => {
              const name = chatTitle(c, t);
              const inbox = multiInbox ? inboxes.get(c.inboxId) : undefined;
              return (
                <li key={c.jid}>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto min-h-14 w-full justify-start gap-3 px-2 py-1.5 font-normal"
                    onClick={() => onPick(c.jid)}
                    data-testid="share-row"
                  >
                    <ChatAvatar name={name} src={c.avatarUrl} seed={c.jid} size="sm" />
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{name}</span>
                      {c.type === 'group' && (
                        <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      )}
                    </span>
                    {inbox && <InboxChip inbox={inbox} className="shrink-0" />}
                  </Button>
                </li>
              );
            })
          )}
        </ul>
        {share.files.length > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="share-limits">
            {t('share.limitsNote')}
          </p>
        )}
      </div>
    </ResponsiveDialog>
  );
}
