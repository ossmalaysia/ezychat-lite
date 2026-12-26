import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MessagePoll } from '@ezychat/shared';
import { ResponsiveDialog } from '@/components/app';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';

/**
 * A WhatsApp poll (docs/polls.md) in its bubble, under the question: each answer with its votes, and
 * View votes for who chose what (as in WhatsApp). It only shows votes: people vote in WhatsApp. `poll` null: the
 * answers never reached EzyChat, so only the question shows.
 */
export function PollCard({
  poll,
  question,
}: Readonly<{ poll: MessagePoll | null; question: string }>) {
  const { t } = useTranslation('inbox');
  const [open, setOpen] = useState(false);
  if (!poll) return <p className="text-xs text-muted-foreground">{t('poll.noAnswers')}</p>;
  const most = Math.max(1, ...poll.options.map((o) => o.voters.length));
  return (
    <div className="mt-1 flex w-full min-w-56 flex-col gap-2 sm:min-w-80" data-testid="poll-card">
      <p className="text-xs text-muted-foreground">
        {poll.multiple ? t('poll.selectMany') : t('poll.selectOne')}
      </p>
      <ul className="flex flex-col gap-2">
        {poll.options.map((option) => (
          <li key={option.name} className="flex flex-col gap-1">
            <span className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{option.name}</span>
              <span className="shrink-0 font-semibold tabular-nums">
                <span aria-hidden="true">{option.voters.length}</span>
                <span className="sr-only">{t('poll.votes', { count: option.voters.length })}</span>
              </span>
            </span>
            <Progress value={(option.voters.length / most) * 100} aria-hidden="true" />
          </li>
        ))}
      </ul>
      {poll.voters ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setOpen(true)}
          className="w-full text-primary hover:text-primary pointer-coarse:min-h-11"
        >
          {t('poll.viewVotes')}
        </Button>
      ) : (
        <p className="py-1.5 text-center text-sm text-muted-foreground">{t('poll.noVotes')}</p>
      )}
      {/* The dialog's touches come up here in React: they are no swipe or long press on the bubble. */}
      <div className="contents" onPointerDown={(e) => e.stopPropagation()}>
        <ResponsiveDialog
          open={open}
          onOpenChange={setOpen}
          title={t('poll.votesTitle')}
          description={question}
        >
          <div className="flex max-h-[60dvh] flex-col gap-4 overflow-y-auto pb-4 sm:pb-0">
            {poll.options.map((option) => (
              <section key={option.name} aria-label={option.name} className="flex flex-col gap-1">
                <h3 className="flex items-start justify-between gap-3 text-sm font-semibold">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{option.name}</span>
                  <span className="shrink-0 font-normal text-muted-foreground">
                    {t('poll.votes', { count: option.voters.length })}
                  </span>
                </h3>
                {option.voters.length > 0 && (
                  <ul className="divide-y rounded-lg border">
                    {option.voters.map((voter, i) => (
                      <li
                        key={voter.jid ?? i}
                        className="px-3 py-2 text-sm [overflow-wrap:anywhere]"
                      >
                        {voter.fromMe ? t('poll.thisNumber') : (voter.name ?? t('poll.someone'))}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </ResponsiveDialog>
      </div>
    </div>
  );
}
