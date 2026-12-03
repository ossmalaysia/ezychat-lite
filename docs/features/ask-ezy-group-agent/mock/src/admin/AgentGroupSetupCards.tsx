import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Banner } from '@/components/app';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { encodeJid } from '../lib/jid';
import { ChatAvatar } from '../inbox/ChatAvatar';
import { GroupIcon } from '../inbox/ChatListItem';
import type { MockAgent } from '../mock/agents';
import { updateGroupSetup, type GroupSetup } from '../mock/groupAgentSetup';
import { useMockInboxes } from '../mock/inboxes';
import { useShownAgents } from '../mock/useAgents';

/**
 * Proposed (ask-ezy-group-agent): the agent page of an agent that Ask Ezy made for a group. These are the app's
 * own cards (`AgentDirectCard.tsx`, `AgentGroupsCard.tsx`: Direct chats with "Answer direct chats", Groups with one
 * row per group and "Reads every message"), rebuilt on the mock's stores because the inherited mock still has the
 * older one-agent-per-number Groups card. Add groups is left out (see design.md, coverage gaps).
 */
export function AgentGroupSetupCards({
  agent,
  name,
  setup,
}: Readonly<{ agent: Pick<MockAgent, 'id' | 'enabled'>; name: string; setup: GroupSetup }>) {
  const { t } = useTranslation('admin');
  const directId = useId();
  const groupsId = useId();
  const { inboxes } = useMockInboxes();
  const { agents } = useShownAgents();
  const inbox = inboxes.find((i) => i.id === setup.inboxId)?.name ?? '';
  const other = agents.find((a) => a.inboxId === setup.inboxId && a.id !== agent.id);

  return (
    <>
      <Card className="gap-4" data-testid="agent-direct">
        <CardHeader>
          <CardTitle>{t('aiDirect.title')}</CardTitle>
          <CardDescription>{t('aiDirect.description', { inbox })}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-3">
            <div className="min-w-0">
              <Label htmlFor={directId}>{t('aiDirect.switch')}</Label>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('aiDirect.switchHint', { name })}
              </p>
            </div>
            <Label
              htmlFor={directId}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
            >
              <Switch
                id={directId}
                data-testid="answer-direct"
                checked={setup.answerDirect}
                onCheckedChange={(answerDirect) => {
                  // One agent per number answers its direct chats (409 `inbox_has_direct_agent`).
                  if (answerDirect && other)
                    toast.error(t('aiDirect.taken', { other: other.name, inbox }));
                  else updateGroupSetup(agent.id, { answerDirect });
                }}
              />
            </Label>
          </div>
          {!setup.answerDirect && (
            <p className="text-sm text-muted-foreground" data-testid="agent-group-only">
              {setup.answerGroups
                ? t('aiDirect.groupOnly', { name })
                : t('aiDirect.answersNothing', { name })}
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="gap-4" data-testid="agent-groups">
        <CardHeader>
          <CardTitle>{t('aiGroups.title')}</CardTitle>
          <CardDescription>{t('aiGroups.description', { name, inbox })}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-3">
            <div className="min-w-0">
              <Label htmlFor={groupsId}>{t('aiGroups.switch')}</Label>
              <p className="mt-1 text-sm text-muted-foreground">{t('aiGroups.switchHint')}</p>
            </div>
            <Label
              htmlFor={groupsId}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
            >
              <Switch
                id={groupsId}
                data-testid="answer-in-groups"
                checked={setup.answerGroups}
                onCheckedChange={(answerGroups) => updateGroupSetup(agent.id, { answerGroups })}
              />
            </Label>
          </div>

          {setup.answerGroups && !agent.enabled && (
            <Banner tone="warning">{t('aiGroups.agentOff', { name })}</Banner>
          )}

          {setup.answerGroups &&
            (setup.groups.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="groups-none-on">
                {t('aiGroups.noneOn', { name })}
              </p>
            ) : (
              <ul
                className="flex flex-col divide-y rounded-lg border"
                aria-label={t('aiGroups.listLabel', { name })}
                data-testid="agent-group-list"
              >
                {setup.groups.map((g) => (
                  <GroupRow
                    key={g.jid}
                    group={g}
                    onListen={(listen) =>
                      updateGroupSetup(agent.id, {
                        groups: setup.groups.map((x) => (x.jid === g.jid ? { ...x, listen } : x)),
                      })
                    }
                    onRemove={() =>
                      updateGroupSetup(agent.id, {
                        groups: setup.groups.filter((x) => x.jid !== g.jid),
                      })
                    }
                  />
                ))}
              </ul>
            ))}
          {setup.answerGroups && (
            <>
              <Banner tone="info">
                <span className="font-medium text-foreground">{t('aiGroups.listenTitle')}</span>
                {': '}
                {t('aiGroups.listenInfo')}
              </Banner>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
                <li>{t('aiGroups.loopGuard', { count: 10, name })}</li>
                <li>{t('aiGroups.lookupsOnly', { name })}</li>
              </ul>
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function GroupRow({
  group: g,
  onListen,
  onRemove,
}: Readonly<{
  group: GroupSetup['groups'][number];
  onListen: (listen: boolean) => void;
  onRemove: () => void;
}>) {
  const { t } = useTranslation('admin');
  const listenId = useId();
  const title = (
    <>
      <span className="flex min-w-0 items-start gap-1 text-sm font-medium">
        <GroupIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="[overflow-wrap:anywhere]">{g.name}</span>
      </span>
      <span className="text-xs text-muted-foreground">
        {g.size != null && `${t('aiGroups.members', { count: g.size })} · `}
        {g.listen ? t('aiGroups.listens') : t('aiGroups.answers')}
      </span>
    </>
  );
  return (
    <li className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <ChatAvatar name={g.name} seed={g.jid} size="sm" />
        {g.real ? (
          <Link
            to={`/chats/${encodeJid(g.jid)}`}
            aria-label={t('aiGroups.openGroup', { group: g.name })}
            className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-md hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {title}
          </Link>
        ) : (
          <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center">{title}</div>
        )}
      </div>
      <div className="flex items-center justify-end gap-1 pl-11 sm:pl-0">
        <Label htmlFor={listenId} className="text-sm font-normal text-muted-foreground">
          {t('aiGroups.listenTitle')}
        </Label>
        <Label
          htmlFor={listenId}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
        >
          <Switch
            id={listenId}
            aria-label={t('aiGroups.listenIn', { group: g.name })}
            checked={g.listen}
            onCheckedChange={onListen}
          />
        </Label>
        <Button
          variant="ghost"
          size="touch"
          aria-label={t('aiGroups.removeFrom', { group: g.name })}
          onClick={onRemove}
        >
          {t('aiGroups.remove')}
        </Button>
      </div>
    </li>
  );
}
