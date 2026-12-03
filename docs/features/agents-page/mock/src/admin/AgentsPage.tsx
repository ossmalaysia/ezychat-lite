// Proposed (agents-page): every AI agent on its own page, out of Members. Desktop: the 5th rail item; phone: a row
// of the Settings list. The rows show what the Members rows showed for an agent (name, type, number, status,
// added) plus what the agent answers (direct chats, groups). An agent's own page is unchanged.
import { useId, useState } from 'react';
import { Bot, Pencil } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { intlTag, isLocale } from '@ezychat/shared';
import { UpgradeNote } from '@/components/app/UpgradeEnterprise';
import { EmptyState, PageHeader, ResponsiveTable, type Column } from '@/components/app';
import { SearchField } from '@/components/app/SearchField';
import { SegmentedControl } from '@/components/app/SegmentedControl';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAiMember } from '../api/ai';
import { InboxChip } from '../inbox/InboxChip';
import type { MockAgent } from '../mock/agents';
import {
  DEMO_REACH,
  demoMaxAgents,
  setAgentsDemo,
  setPhoneDemo,
  useAgentsPageDemo,
  type AgentReach,
  type AgentsDemo,
  type PhoneDemo,
} from '../mock/agentsPage';
import { EditionSwitch } from '../mock/EditionSwitch';
import { useMockGroups } from '../mock/groups';
import { inboxOfChat, useMockInboxes } from '../mock/inboxes';
import { useShownAgents } from '../mock/useAgents';
import { connectionReady } from './ai-status';
import { ErrorState, ListSkeleton } from './adminUi';
import { MovedNote, agentPill, type AgentPill } from './AgentPage';

/** Agents shown before the list gets a search box (a short list needs none). */
const SEARCH_FROM = 6;

const PILL_CLASS: Record<AgentPill, string> = {
  on: 'bg-success/15 text-success',
  off: '',
  needsKnowledge: 'bg-warning/15 text-foreground',
  needsConnection: 'bg-danger/15 text-danger',
};

function formatDate(ts: number, language: string) {
  return new Intl.DateTimeFormat(intlTag(isLocale(language) ? language : 'en'), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(ts);
}

/** What each agent answers: the demo agents carry it; the others read the groups stand-in of their number. */
function useReach(): (agent: MockAgent) => AgentReach {
  const groups = useMockGroups().data;
  const inboxes = useMockInboxes();
  return (agent) => {
    const demo = DEMO_REACH[agent.id];
    if (demo) return demo;
    const on = Boolean(groups?.agents[agent.id]);
    const count = on
      ? (groups?.groups ?? []).filter(
          (g) => g.enabled && inboxOfChat(inboxes, g.jid)?.id === agent.inboxId,
        ).length
      : 0;
    return { direct: agent.inboxId !== null, groups: count };
  };
}

export function AgentsPage() {
  const { t, i18n } = useTranslation(['admin', 'common']);
  const status = useAiMember();
  const { inboxes } = useMockInboxes();
  const { shown, lite } = useShownAgents();
  const demo = useAgentsPageDemo().agents;
  const reachOf = useReach();
  const [search, setSearch] = useState('');

  const max = demoMaxAgents(lite, demo, shown.length);
  const canAdd = shown.length < max;
  const multiNumber = !lite && inboxes.length > 1;
  const presetName = (agent: MockAgent) =>
    t('mockAgents.preset.badge', { preset: t(`mockAgents.preset.${agent.preset}`) });
  const inboxOf = (agent: MockAgent) => inboxes.find((i) => i.id === agent.inboxId);
  const searchable = shown.length >= SEARCH_FROM;
  const query = searchable ? search.trim().toLocaleLowerCase() : '';
  const list = shown.filter((a) =>
    `${a.name} ${presetName(a)} ${inboxOf(a)?.name ?? ''} ${inboxOf(a)?.number ?? ''}`
      .toLocaleLowerCase()
      .includes(query),
  );
  const ready = status.data ? connectionReady(status.data) : null;

  const identity = (agent: MockAgent) => (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-8 shrink-0">
        <AvatarFallback className="bg-primary/10 text-primary">
          <Bot className="size-4" aria-hidden />
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 md:max-w-80">
        <p className="font-medium [overflow-wrap:anywhere] md:truncate" title={agent.name}>
          <Link
            to={`/admin/agents/${agent.id}`}
            className="underline-offset-4 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
            data-testid="agent-link"
          >
            {agent.name}
          </Link>
        </p>
        <p className="truncate text-sm text-muted-foreground">{presetName(agent)}</p>
      </div>
    </div>
  );

  const answers = (agent: MockAgent) => {
    const inbox = inboxOf(agent);
    const reach = reachOf(agent);
    const parts = [
      reach.direct ? t('agentsPage.reach.direct') : null,
      reach.groups > 0 ? t('agentsPage.reach.groups', { count: reach.groups }) : null,
    ].filter(Boolean);
    return (
      <div className="flex min-w-0 flex-col items-start gap-1" data-testid="agent-answers">
        {multiNumber && inbox && <InboxChip inbox={inbox} />}
        {!inbox ? (
          <span className="text-sm text-warning">{t('agentsPage.reach.noNumber')}</span>
        ) : (
          <span className="text-sm text-muted-foreground">
            {!reach.direct && reach.groups > 0 && (
              <Badge variant="secondary" className="mr-1.5" data-testid="agent-groups-only">
                {t('agentsPage.reach.groupsOnly')}
              </Badge>
            )}
            {parts.length > 0 ? parts.join(' · ') : t('agentsPage.reach.none')}
          </span>
        )}
      </div>
    );
  };

  const pill = (agent: MockAgent) => {
    // No status word until the connection state is known (never a "Needs connection" flash).
    if (ready === null) return null;
    const value = agentPill(ready, agent);
    return (
      <Badge
        variant={value === 'off' ? 'secondary' : 'default'}
        className={PILL_CLASS[value] || undefined}
        data-testid="agent-status"
      >
        {t(`ai.page.pill.${value}`)}
      </Badge>
    );
  };

  const added = (agent: MockAgent) => (
    <time dateTime={new Date(agent.createdAt).toISOString()} className="whitespace-nowrap">
      {formatDate(agent.createdAt, i18n.language)}
    </time>
  );

  const columns: Column<MockAgent>[] = [
    { key: 'agent', header: t('agentsPage.columns.agent'), cell: identity },
    { key: 'answers', header: t('agentsPage.columns.answers'), cell: answers },
    { key: 'status', header: t('agentsPage.columns.status'), cell: pill },
    {
      key: 'created',
      header: t('agentsPage.columns.created'),
      cell: (a) => <span className="text-muted-foreground">{added(a)}</span>,
    },
    {
      key: 'actions',
      header: <span className="sr-only md:not-sr-only">{t('agentsPage.columns.actions')}</span>,
      className: 'md:text-right',
      cell: (a) => (
        <Button asChild size="touch" variant="outline" className="md:pointer-fine:min-h-8">
          <Link to={`/admin/agents/${a.id}`}>
            <Pencil aria-hidden />
            {t('common:actions.edit')}
          </Link>
        </Button>
      ),
    },
  ];

  const addButton = (variant: 'default' | 'outline') => (
    <Button asChild variant={variant} size="touch" className="md:min-h-9" data-testid="add-agent">
      <Link to="/admin/agents/new">
        <Bot aria-hidden />
        {t('mockAgents.members.add')}
      </Link>
    </Button>
  );

  return (
    <div data-testid="agents-page">
      <div className="mb-4 flex flex-col gap-2">
        <EditionSwitch />
        <DemoSwitch demo={demo} />
        <PhoneVariantSwitch />
        <MovedNote />
      </div>
      <PageHeader
        title={t('agentsPage.title')}
        description={t('agentsPage.description')}
        actions={status.data && canAdd && shown.length > 0 ? addButton('default') : undefined}
      />
      {/* Why Add AI agent is missing: the edition's limit (Lite: the existing upgrade note). */}
      {status.data && !canAdd && !lite && (
        <p className="mb-4 text-sm text-muted-foreground" data-testid="agent-limit-hint">
          {t('agentsPage.limit', { count: max })}
        </p>
      )}
      {status.data && lite && shown.length > 0 && <UpgradeNote className="mb-4" reason="agents" />}

      {!status.data ? (
        status.isError ? (
          <ErrorState error={status.error} onRetry={() => void status.refetch()} />
        ) : (
          <ListSkeleton />
        )
      ) : shown.length === 0 ? (
        <EmptyState
          title={t('agentsPage.empty.title')}
          description={t('agentsPage.empty.body')}
          action={addButton('default')}
        />
      ) : (
        <>
          <div className="mb-4 space-y-2">
            {searchable && (
              <SearchField
                value={search}
                onChange={setSearch}
                label={t('agentsPage.searchLabel')}
                placeholder={t('agentsPage.searchPlaceholder')}
              />
            )}
            <p role="status" className="text-sm text-muted-foreground" data-testid="agents-count">
              {query
                ? t('agentsPage.countShown', { shown: list.length, count: shown.length })
                : t('agentsPage.count', { count: shown.length })}
            </p>
          </div>
          <ResponsiveTable
            rows={list}
            columns={columns}
            rowKey={(a) => a.id}
            renderMobileRow={(a) => (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  {identity(a)}
                  <Button asChild size="icon-touch" variant="ghost" className="shrink-0">
                    <Link
                      to={`/admin/agents/${a.id}`}
                      aria-label={t('members.actions.editMember', { name: a.name })}
                    >
                      <Pencil aria-hidden />
                    </Link>
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pl-11">{pill(a)}</div>
                <div className="pl-11">{answers(a)}</div>
                <p className="pl-11 text-xs text-muted-foreground">
                  {t('agentsPage.added')} {added(a)}
                </p>
              </div>
            )}
            empty={
              <EmptyState
                title={t('agentsPage.empty.noMatchTitle')}
                description={t('agentsPage.empty.noMatchBody')}
                action={
                  <Button variant="outline" size="touch" onClick={() => setSearch('')}>
                    {t('members.empty.clearSearch')}
                  </Button>
                }
              />
            }
          />
        </>
      )}
    </div>
  );
}

/**
 * Mock only, open question 1 (design.md): where Agents is on a phone. Shown on the Agents page and on the phone
 * Settings list, so either variant can be left again. English only, never in the app.
 */
export function PhoneVariantSwitch() {
  const { t } = useTranslation('admin');
  const phone = useAgentsPageDemo().phone;
  const labelId = useId();
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2"
      data-testid="mock-phone-variant"
    >
      <Badge variant="outline">{t('mockAgents.proposed')}</Badge>
      <span id={labelId} className="text-sm font-medium">
        Phone
      </span>
      <SegmentedControl<PhoneDemo>
        size="sm"
        aria-labelledby={labelId}
        value={phone}
        onValueChange={setPhoneDemo}
        options={[
          { value: 'tab', label: 'Agents tab' },
          { value: 'settings', label: 'Under Settings' },
        ]}
      />
    </div>
  );
}

/** Mock only: which demo list the page shows, and an old address to try. English only, never in the app. */
function DemoSwitch({ demo }: Readonly<{ demo: AgentsDemo }>) {
  const { t } = useTranslation('admin');
  const labelId = useId();
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2"
      data-testid="mock-agents-demo"
    >
      <Badge variant="outline">{t('mockAgents.proposed')}</Badge>
      <span id={labelId} className="text-sm font-medium">
        Demo list
      </span>
      <SegmentedControl<AgentsDemo>
        size="sm"
        aria-labelledby={labelId}
        value={demo}
        onValueChange={setAgentsDemo}
        options={[
          { value: 'saved', label: 'Two' },
          { value: 'many', label: 'Five' },
          { value: 'limit', label: 'At the limit' },
          { value: 'none', label: 'None' },
        ]}
      />
      <Link
        to="/admin/members/ai"
        className="text-sm text-primary underline underline-offset-4"
        data-testid="old-link"
      >
        Open an old link
      </Link>
    </div>
  );
}
