import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { MockAgent } from '../mock/agents';
import { useMockInboxes } from '../mock/inboxes';
import { setAgentPolls, useAgentPolls } from '../mock/polls';

/**
 * Proposed (whatsapp-polls): agent page → Polls. Off for every agent; on, the agent may send WhatsApp polls and
 * its instructions decide when. A WhatsApp Business API number has no polls, so the switch is greyed out there.
 */
export function AgentPollsCard({
  agent,
  name,
}: Readonly<{ agent: Pick<MockAgent, 'id' | 'inboxId'>; name: string }>) {
  const { t } = useTranslation('admin');
  const switchId = useId();
  const inbox = useMockInboxes().inboxes.find((i) => i.id === agent.inboxId);
  const available = inbox?.type !== 'business_api';
  const on = useAgentPolls(agent.id);
  return (
    <Card className="gap-4" data-testid="agent-polls">
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <CardTitle>{t('ai.polls.title')}</CardTitle>
          <Badge variant="outline">{t('mockSuggest.proposed')}</Badge>
        </div>
        <CardDescription>{t('ai.polls.description', { name })}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-3">
          <div className="min-w-0">
            <Label htmlFor={switchId}>{t('ai.polls.switch')}</Label>
            <p className="mt-1 text-sm text-muted-foreground">
              {!available
                ? t('ai.polls.unavailable')
                : on
                  ? t('ai.polls.onHint', { name })
                  : t('ai.polls.offHint', { name })}
            </p>
          </div>
          <Label
            htmlFor={switchId}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
          >
            <Switch
              id={switchId}
              data-testid="agent-polls-switch"
              checked={available && on}
              disabled={!available}
              onCheckedChange={(enabled) => setAgentPolls(agent.id, enabled)}
            />
          </Label>
        </div>
        {available && on && (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{t('ai.polls.exampleLabel')}</span>{' '}
            {t('ai.polls.example')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
