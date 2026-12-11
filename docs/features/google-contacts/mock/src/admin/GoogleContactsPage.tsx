import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine, Check, ContactRound, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Banner, EmptyState, ResponsiveDialog, StatusDot } from '@/components/app';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatRelative } from '@/lib/format';
import { CONNECTORS } from '@/mock/connectorCatalog';
import {
  CONTACTS_ACCOUNT,
  SYNC_EVERY_HOURS,
  contactsActions,
  contactsStatus,
  useGoogleContacts,
  type ContactsSettings,
} from '@/mock/googleContacts';
import { ConnectorBreadcrumb } from './ConnectorDetailPage';
import { ConnectorIcon, ConnectorStatusBadge } from './ConnectorsGalleryPage';
import { ConfirmDialog } from './adminUi';

const TABS = ['overview', 'settings'] as const;
type Tab = (typeof TABS)[number];

/**
 * Proposed (google-contacts): `/admin/connectors/google-contacts`. Overview (what it does both ways,
 * the Google account with the last sync and Sync now, your data) and Settings (which customers are
 * saved to Google). One Google account for the whole app; no AI agent settings: it is a sync, not an
 * AI tool.
 */
export function GoogleContactsPage() {
  const { t } = useTranslation('admin');
  const [params, setParams] = useSearchParams();
  const contacts = useGoogleContacts();
  const c = CONNECTORS.find((x) => x.id === 'google-contacts')!;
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
    <div className="flex flex-col gap-4" data-testid="connector-page-google-contacts">
      <ConnectorBreadcrumb name={t('mockContacts.name')} />
      <div className="flex items-start gap-4">
        <ConnectorIcon c={c} size="lg" />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight break-words">
              {t('mockContacts.name')}
            </h1>
            <ConnectorStatusBadge status={contactsStatus(contacts.state)} />
            <Badge variant="outline">{t('mockSuggest.proposed')}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {t('mockConnectors.byCore')} · {t('mockConnectors.category.crm')}
          </p>
        </div>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 scroll-px-4 overflow-x-auto px-4 pb-1">
          <TabsList variant="line" className="w-max justify-start">
            {TABS.map((id) => (
              <TabsTrigger key={id} value={id} className="min-h-11 flex-none px-3 md:min-h-9">
                {t(`mockConnectors.tabs.${id}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="overview" className="flex flex-col gap-4">
          <About />
          <AccountCard onOpenSettings={() => setTab('settings')} />
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>{t('mockConnectors.privacyTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>{t('mockContacts.privacy1')}</p>
              <p>{t('mockContacts.privacy2')}</p>
              <p>{t('mockContacts.privacy3')}</p>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="settings" className="flex flex-col gap-4">
          {contacts.state === 'disconnected' ? (
            <EmptyState
              title={t('mockContacts.settings.notConnected')}
              description={t('mockContacts.settings.notConnectedHint')}
              action={
                <Button size="touch" onClick={() => setTab('overview')}>
                  {t('mockContacts.connect')}
                </Button>
              }
            />
          ) : (
            <SettingsCard />
          )}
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
        <CardTitle>{t('mockConnectors.aboutTitle')}</CardTitle>
        <CardDescription>{t('mockContacts.long')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <ul className="flex flex-col divide-y rounded-lg border">
          {ways.map(({ key, icon: Icon }) => (
            <li key={key} className="flex items-start gap-3 px-3 py-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-medium">{t(`mockContacts.ways.${key}`)}</span>
                <span className="text-sm text-muted-foreground">
                  {t(`mockContacts.ways.${key}Hint`)}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">{t('mockContacts.never')}</p>
        <p className="text-sm text-muted-foreground">{t('mockContacts.notAi')}</p>
      </CardContent>
    </Card>
  );
}

/** The last run in one line of counts. */
function SyncSummary() {
  const { t } = useTranslation('admin');
  const { lastSync } = useGoogleContacts();
  if (!lastSync) return <p className="text-sm text-muted-foreground">{t('mockContacts.sync.never')}</p>;
  if (!lastSync.ok)
    return (
      <p className="text-sm text-warning">
        {t('mockContacts.sync.failed', { when: formatRelative(lastSync.at) })}
      </p>
    );
  const parts = [
    t('mockContacts.sync.read', { count: lastSync.read }),
    t('mockContacts.sync.filled', { count: lastSync.filled }),
    t('mockContacts.sync.saved', { count: lastSync.saved }),
  ];
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="google-contacts-last-sync">
      <span>{t('mockContacts.sync.last', { when: formatRelative(lastSync.at) })}</span>
      <span className="text-muted-foreground">{parts.join(' · ')}</span>
      {lastSync.ambiguous > 0 && (
        <span className="text-muted-foreground">
          {t('mockContacts.sync.ambiguous', { count: lastSync.ambiguous })}
        </span>
      )}
    </div>
  );
}

/** The Google account card: connect, state, last sync, Sync now, Disconnect. */
function AccountCard({ onOpenSettings }: Readonly<{ onOpenSettings: () => void }>) {
  const { t } = useTranslation('admin');
  const contacts = useGoogleContacts();
  const mockId = useId();
  const [consent, setConsent] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const state = contacts.state;
  const tone = state === 'connected' ? 'success' : state === 'disconnected' ? 'muted' : 'warning';
  useEffect(() => {
    if (!syncing) return;
    const timer = setTimeout(() => {
      const result = contactsActions.syncNow();
      setSyncing(false);
      if (result.ok) toast.success(t('mockContacts.sync.done'));
      else toast.error(t('mockContacts.sync.failedToast'));
    }, 900);
    return () => clearTimeout(timer);
  }, [syncing, t]);
  const connect = () => {
    setConsent(false);
    setSyncing(true);
    contactsActions.connect();
    toast.success(t('mockContacts.connected', { account: CONTACTS_ACCOUNT }));
  };
  return (
    <Card data-testid="google-contacts-account">
      <CardHeader>
        <CardTitle>{t('mockContacts.accountTitle')}</CardTitle>
        <CardDescription>{t('mockContacts.accountDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {state === 'disconnected' ? (
          <>
            <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              {(['what1', 'what2', 'what3'] as const).map((key) => (
                <li key={key} className="flex items-start gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                  {t(`mockContacts.${key}`)}
                </li>
              ))}
            </ul>
            <Button size="touch" className="self-start" onClick={() => setConsent(true)}>
              <ContactRound aria-hidden />
              {t('mockContacts.connect')}
            </Button>
            <p className="text-sm text-muted-foreground">{t('mockContacts.connectHint')}</p>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm text-muted-foreground">{t('mockCalendar.account')}</span>
                <span className="font-medium break-all">{contacts.account}</span>
              </div>
              <span className="flex items-center gap-2 text-sm">
                <StatusDot tone={tone} />
                {t(`mockCalendar.state.${state}`)}
              </span>
            </div>
            {state === 'expired' && (
              <Banner tone="warning" title={t('mockContacts.expiredTitle')}>
                <span className="flex flex-col items-start gap-2">
                  {t('mockContacts.expiredBody')}
                  <Button size="touch" variant="outline" onClick={() => setConsent(true)}>
                    {t('mockCalendar.signInAgain')}
                  </Button>
                </span>
              </Banner>
            )}
            {state === 'unavailable' && (
              <Banner tone="warning" title={t('mockContacts.unavailableTitle')}>
                {t('mockContacts.unavailableBody')}
              </Banner>
            )}
            <div className="flex flex-col gap-3 rounded-lg border px-3 py-3">
              {syncing ? (
                <p className="flex items-center gap-2 text-sm" role="status">
                  <RefreshCw className="size-4 animate-spin" aria-hidden />
                  {t('mockContacts.sync.running')}
                </p>
              ) : (
                <SyncSummary />
              )}
              <p className="text-sm text-muted-foreground">
                {t('mockContacts.sync.schedule', { hours: SYNC_EVERY_HOURS })}
              </p>
              <Button
                size="touch"
                variant="outline"
                className="self-start"
                disabled={syncing || state === 'expired'}
                aria-busy={syncing}
                onClick={() => setSyncing(true)}
              >
                <RefreshCw aria-hidden />
                {t('mockContacts.sync.now')}
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {t('mockContacts.whoIsSaved')}{' '}
              <Button variant="link" className="h-auto p-0 align-baseline" onClick={onOpenSettings}>
                {t('mockConnectors.gc.openSettings')}
              </Button>
            </p>
            <Button
              size="touch"
              variant="outline"
              className="self-start"
              onClick={() => setConfirmDisconnect(true)}
            >
              {t('mockCalendar.disconnect')}
            </Button>
            <div
              className="flex flex-col gap-3 rounded-lg border border-dashed px-3 py-3"
              data-testid="mock-contacts-controls"
            >
              <Badge variant="outline" className="self-start">
                {t('mockSuggest.mockControls')}
              </Badge>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span id={mockId} className="text-sm font-medium">
                  {t('mockContacts.mockGoogle')}
                </span>
                <span role="group" aria-labelledby={mockId} className="flex flex-wrap gap-2">
                  {(
                    [
                      ['connected', 'mockCalendar.mockOk'],
                      ['expired', 'mockCalendar.mockExpired'],
                      ['unavailable', 'mockCalendar.mockDown'],
                    ] as const
                  ).map(([value, key]) => (
                    <Button
                      key={value}
                      size="sm"
                      variant={state === value ? 'default' : 'outline'}
                      aria-pressed={state === value}
                      className="min-h-9 pointer-coarse:min-h-11"
                      onClick={() => contactsActions.setState(value)}
                    >
                      {t(key)}
                    </Button>
                  ))}
                </span>
              </div>
            </div>
          </>
        )}
      </CardContent>
      <ResponsiveDialog
        open={consent}
        onOpenChange={setConsent}
        title={t('mockContacts.consentTitle')}
        description={t('mockCalendar.consentMock')}
        footer={
          <>
            <Button size="touch" variant="outline" onClick={() => setConsent(false)}>
              {t('mockCalendar.consentCancel')}
            </Button>
            <Button size="touch" onClick={connect}>
              {t('mockCalendar.consentAllow')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 pb-2 text-sm" data-testid="google-contacts-consent">
          <p>
            {t('mockCalendar.consentAccount')}{' '}
            <span className="font-medium break-all">{CONTACTS_ACCOUNT}</span>
          </p>
          <p className="font-medium">{t('mockCalendar.consentWants')}</p>
          <p className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            {t('mockContacts.scope')}
          </p>
          <p className="text-muted-foreground">{t('mockContacts.scopeNote')}</p>
        </div>
      </ResponsiveDialog>
      <ConfirmDialog
        open={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        title={t('mockContacts.disconnectTitle')}
        confirmLabel={t('mockCalendar.disconnect')}
        danger
        onConfirm={() => {
          contactsActions.disconnect();
          setConfirmDisconnect(false);
        }}
      >
        <div className="flex flex-col gap-2 text-sm text-muted-foreground">
          <p>{t('mockContacts.disconnectBody1')}</p>
          <p>{t('mockContacts.disconnectBody2')}</p>
        </div>
      </ConfirmDialog>
    </Card>
  );
}

/** Which customers EzyChat saves to Google Contacts. */
function SettingsCard() {
  const { t } = useTranslation('admin');
  const contacts = useGoogleContacts();
  const [draft, setDraft] = useState<ContactsSettings>(contacts.settings);
  const named = useId();
  const every = useId();
  const changed =
    draft.saveNamed !== contacts.settings.saveNamed ||
    draft.saveEveryChat !== contacts.settings.saveEveryChat;
  return (
    <Card data-testid="google-contacts-settings">
      <CardHeader>
        <CardTitle>{t('mockContacts.settings.title')}</CardTitle>
        <CardDescription>{t('mockContacts.settings.description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={named}>{t('mockContacts.settings.saveNamed')}</Label>
            <span className="text-sm text-muted-foreground">
              {t('mockContacts.settings.saveNamedHint')}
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
            <Label htmlFor={every}>{t('mockContacts.settings.saveEvery')}</Label>
            <span className="text-sm text-muted-foreground">
              {t('mockContacts.settings.saveEveryHint')}
            </span>
          </div>
          <Switch
            id={every}
            checked={draft.saveEveryChat}
            onCheckedChange={(v) => setDraft({ ...draft, saveEveryChat: v })}
          />
        </div>
        <p className="text-sm text-muted-foreground">{t('mockContacts.settings.group')}</p>
        <Button
          size="touch"
          className="self-start"
          disabled={!changed}
          onClick={() => {
            contactsActions.saveSettings(draft);
            toast.success(t('mockContacts.settings.saved'));
          }}
        >
          {t('mockContacts.settings.save')}
        </Button>
      </CardContent>
    </Card>
  );
}
