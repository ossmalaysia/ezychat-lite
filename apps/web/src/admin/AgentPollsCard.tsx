import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useSetAgentPolls } from '../api/ai';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

/**
 * Agent page → Polls (docs/polls.md); saves at once. Off for every agent; on, the agent may send WhatsApp polls and
 * its instructions decide when. A WhatsApp Business API number has no polls, so the switch is greyed out there.
 */
export function AgentPollsCard({
  agentId,
  name,
  enabled,
  available,
}: Readonly<{
  agentId: number;
  name: string;
  enabled: boolean;
  /** The agent's number has polls (a linked phone). */
  available: boolean;
}>) {
  const { t } = useTranslation('admin');
  const switchId = useId();
  const save = useSetAgentPolls(agentId);
  const on = available && enabled;
  let hint = t('ai.polls.unavailable');
  if (available) hint = on ? t('ai.polls.onHint', { name }) : t('ai.polls.offHint', { name });
  return (
    <Card className="gap-4" data-testid="agent-polls">
      <CardHeader>
        <CardTitle>{t('ai.polls.title')}</CardTitle>
        <CardDescription>{t('ai.polls.description', { name })}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-3">
          <div className="min-w-0">
            <Label htmlFor={switchId}>{t('ai.polls.switch')}</Label>
            <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
          </div>
          <Label
            htmlFor={switchId}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
          >
            <Switch
              id={switchId}
              data-testid="agent-polls-switch"
              checked={on}
              disabled={!available || save.isPending}
              onCheckedChange={(next) =>
                save.mutate(next, { onError: () => toast.error(t('ai.polls.saveFailed')) })
              }
            />
          </Label>
        </div>
        {on && (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{t('ai.polls.exampleLabel')}</span>{' '}
            {t('ai.polls.example')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
