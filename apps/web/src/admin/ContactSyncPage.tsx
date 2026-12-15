import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine, ContactRound, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { GoogleContactsSettings, GoogleContactsStatus } from '@ezychat/shared';
import {
  googleContactsKey,
  useGoogleContacts,
  useGoogleContactsConnect,
  useGoogleContactsDisconnect,
  useGoogleContactsProgress,
  useGoogleContactsSettings,
  useGoogleContactsSync,
} from '../api/contact-sync';
import { errorMessage } from '../api/client';
import { Banner, EmptyState, PageHeader, StatusDot } from '@/components/app';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatRelative } from '@/lib/format';
import { ErrorState, ListSkeleton, Pending } from './adminUi';
import { GoogleAccountCard, useGoogleConnectFlow } from './connectors/google-connect';

const TABS = ['overview', 'settings'] as const;
type Tab = (typeof TABS)[number];

/** Google refreshes the sync every 6 hours (`connectors/google-contacts/service.ts`). */
const SYNC_EVERY_HOURS = 6;

const TONE = {
  connected: 'success',
  expired: 'warning',
  unavailable: 'warning',
  disconnected: 'muted',
  not_configured: 'muted',
} as const;

/**
 * Settings → Contact sync (`/admin/contact-sync`, admins): the two-way Google Contacts sync. A sync
 * between EzyChat and Google, never an AI tool, so it is not in Connectors (owner 2026-12-11; rules in
 * docs/google-contacts.md, confirmed mock docs/features/google-contacts/).
 */
export function ContactSyncPage() {
  const { t } = useTranslation('admin');
  const [params, setParams] = useSearchParams();
  const query = useGoogleContacts();
  const state = query.data?.state;
  const tabParam = params.get('tab');
  const tab: Tab = TABS.includes(tabParam as Tab) ? (tabParam as Tab) : 'overview';
  const setTab = (next: string) =>
    setParams(
      (p) => {
        p.set('tab', next);
        return p;
      },
      { replace: true },
    );
  return (
    <div className="flex flex-col gap-4" data-testid="contact-sync-page">
      <PageHeader
        className="pb-0"
        title={t('contactSync.title')}
        description={t('contactSync.intro')}
      />
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-surface">
          <ContactRound className="size-5 text-muted-foreground" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold break-words">{t('contactSync.name')}</h2>
          {state && state !== 'disconnected' && state !== 'not_configured' && (
            <span className="flex items-center gap-1.5 text-sm" data-testid="contact-sync-state">
              <StatusDot tone={TONE[state]} />
              {t(`connectors.gc.state.${state}`)}
            </span>
          )}
        </div>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 scroll-px-4 overflow-x-auto px-4 pb-1">
          <TabsList variant="line" className="w-max justify-start">
            {TABS.map((id) => (
              <TabsTrigger key={id} value={id} className="min-h-11 flex-none px-3 md:min-h-9">
                {t(`connectors.tabs.${id}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="overview" className="flex flex-col gap-4">
          <About />
          <AccountCard onOpenSettings={() => setTab('settings')} />
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>{t('connectors.privacyTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>{t('contactSync.privacy1')}</p>
              <p>{t('contactSync.privacy2')}</p>
              <p>{t('contactSync.privacy3')}</p>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="settings" className="flex flex-col gap-4">
          {query.isPending && <ListSkeleton rows={2} />}
          {query.error && <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
          {query.data &&
            (state === 'disconnected' || state === 'not_configured' ? (
              <EmptyState
                title={t('contactSync.settings.notConnected')}
                description={t('contactSync.settings.notConnectedHint')}
                action={
                  <Button size="touch" onClick={() => setTab('overview')}>
                    {t('contactSync.connect')}
                  </Button>
                }
              />
            ) : (
              <SettingsCard saved={query.data.settings} />
            ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function About() {
  const { t } = useTranslation('admin');
  const ways = [
    { key: 'fromGoogle', icon: ArrowDownToLine },
    { key: 'toGoogle', icon: ArrowUpFromLine },
  ] as const;
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>{t('connectors.aboutTitle')}</CardTitle>
        <CardDescription>{t('contactSync.long')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <ul className="flex flex-col divide-y rounded-lg border">
          {ways.map(({ key, icon: Icon }) => (
            <li key={key} className="flex items-start gap-3 px-3 py-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-medium">{t(`contactSync.ways.${key}`)}</span>
                <span className="text-sm text-muted-foreground">
                  {t(`contactSync.ways.${key}Hint`)}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">{t('contactSync.never')}</p>
        <p className="text-sm text-muted-foreground">{t('contactSync.notAi')}</p>
      </CardContent>
    </Card>
  );
}

/** The last run in one line of counts. */
export function SyncSummary({
  lastSync,
}: Readonly<{ lastSync: GoogleContactsStatus['lastSync'] }>) {
  const { t } = useTranslation('admin');
  if (!lastSync)
    return <p className="text-sm text-muted-foreground">{t('contactSync.sync.never')}</p>;
  if (!lastSync.ok)
    return (
      <p className="text-sm text-warning" data-testid="google-contacts-last-sync">
        {t('contactSync.sync.failed', { when: formatRelative(lastSync.at) })}
      </p>
    );
  const parts = [
    // A later sync reads only what changed: "0 contacts read" looked like lost contacts.
    lastSync.kind === 'changes' && lastSync.read === 0
      ? t('contactSync.sync.noChanges')
      : t('contactSync.sync.read', { count: lastSync.read }),
    t('contactSync.sync.filled', { count: lastSync.filled }),
    t('contactSync.sync.saved', { count: lastSync.saved }),
  ];
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="google-contacts-last-sync">
      <span>{t('contactSync.sync.last', { when: formatRelative(lastSync.at) })}</span>
      <span className="text-muted-foreground">{parts.join(' · ')}</span>
      {lastSync.ambiguous > 0 && (
        <span className="text-muted-foreground">
          {t('contactSync.sync.ambiguous', { count: lastSync.ambiguous })}
        </span>
      )}
    </div>
  );
}

/** The Google account card with the sync box: last sync, schedule and Sync now. */
function AccountCard({ onOpenSettings }: Readonly<{ onOpenSettings: () => void }>) {
  const { t } = useTranslation('admin');
  const query = useGoogleContacts();
  const sync = useGoogleContactsSync();
  const flow = useGoogleConnectFlow({
    useStart: useGoogleContactsConnect,
    useProgress: useGoogleContactsProgress,
    statusKey: googleContactsKey,
    connectedToast: t('contactSync.connectedToast'),
  });
  const data = query.data;
  const syncing = sync.isPending || !!data?.syncing;
  return (
    <GoogleAccountCard
      testId="google-contacts-account"
      icon={ContactRound}
      query={query}
      flow={flow}
      disconnect={useGoogleContactsDisconnect()}
      onOpenSettings={onOpenSettings}
      texts={{
        description: t('contactSync.accountDescription'),
        what: [t('contactSync.what1'), t('contactSync.what2'), t('contactSync.what3')],
        connect: t('contactSync.connect'),
        connectHint: t('contactSync.connectHint'),
        expiredBody: t('contactSync.expiredBody'),
        unavailableTitle: t('contactSync.unavailableTitle'),
        unavailableBody: t('contactSync.unavailableBody'),
        perAgent: t('contactSync.whoIsSaved'),
        disconnectTitle: t('contactSync.disconnectTitle'),
        disconnectBody: t('contactSync.disconnectBody'),
        disconnected: t('contactSync.disconnected'),
      }}
    >
      {data && (
        <div
          className="flex flex-col gap-3 rounded-lg border px-3 py-3"
          data-testid="google-contacts-sync"
        >
          {syncing ? (
            <output className="flex items-center gap-2 text-sm">
              <RefreshCw className="size-4 animate-spin" aria-hidden />
              {t('contactSync.sync.running')}
            </output>
          ) : (
            <SyncSummary lastSync={data.lastSync} />
          )}
          <p className="text-sm text-muted-foreground">
            {t('contactSync.sync.schedule', { hours: SYNC_EVERY_HOURS })}
          </p>
          {sync.error && <Banner tone="danger">{errorMessage(sync.error)}</Banner>}
          <Button
            size="touch"
            variant="outline"
            className="self-start"
            disabled={syncing || data.state === 'expired'}
            aria-busy={syncing}
            onClick={() =>
              sync.mutate(undefined, {
                onSuccess: (status) => {
                  if (status.lastSync?.ok) toast.success(t('contactSync.sync.done'));
                  else toast.error(t('contactSync.sync.failedToast'));
                },
              })
            }
          >
            <RefreshCw aria-hidden />
            {t('contactSync.sync.now')}
          </Button>
        </div>
      )}
    </GoogleAccountCard>
  );
}

/** Which customers EzyChat saves to Google Contacts. */
function SettingsCard({ saved }: Readonly<{ saved: GoogleContactsSettings }>) {
  const { t } = useTranslation('admin');
  const save = useGoogleContactsSettings();
  const [draft, setDraft] = useState<GoogleContactsSettings>(saved);
  useEffect(() => setDraft(saved), [saved]);
  const named = useId();
  const every = useId();
  const changed =
    draft.saveNamed !== saved.saveNamed || draft.saveEveryChat !== saved.saveEveryChat;
  return (
    <Card data-testid="google-contacts-settings">
      <CardHeader>
        <CardTitle>{t('contactSync.settings.title')}</CardTitle>
        <CardDescription>{t('contactSync.settings.description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={named}>{t('contactSync.settings.saveNamed')}</Label>
            <span className="text-sm text-muted-foreground">
              {t('contactSync.settings.saveNamedHint')}
            </span>
          </div>
          <Switch
            id={named}
            checked={draft.saveNamed}
            onCheckedChange={(v) => setDraft({ ...draft, saveNamed: v })}
          />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={every}>{t('contactSync.settings.saveEvery')}</Label>
            <span className="text-sm text-muted-foreground">
              {t('contactSync.settings.saveEveryHint')}
            </span>
          </div>
          <Switch
            id={every}
            checked={draft.saveEveryChat}
            onCheckedChange={(v) => setDraft({ ...draft, saveEveryChat: v })}
          />
        </div>
        <p className="text-sm text-muted-foreground">{t('contactSync.settings.group')}</p>
        {save.error && <Banner tone="danger">{errorMessage(save.error)}</Banner>}
        <Button
          size="touch"
          className="self-start"
          disabled={!changed || save.isPending}
          onClick={() =>
            save.mutate(draft, { onSuccess: () => toast.success(t('contactSync.settings.saved')) })
          }
        >
          <Pending show={save.isPending} />
          {t('contactSync.settings.save')}
        </Button>
      </CardContent>
    </Card>
  );
}
