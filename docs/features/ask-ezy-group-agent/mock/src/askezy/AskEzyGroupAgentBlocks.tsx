import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, RotateCcw, Undo2, X } from 'lucide-react';
import type { AskEzyBlock as AskBlock } from '@ezychat/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Banner } from '@/components/app';
import { cn } from '@/lib/utils';
import { useMockAgents } from '../mock/agents';
import {
  applyGroupAgent,
  discardGroupAgent,
  showGroupAgentAgain,
  undoGroupAgent,
  useCardState,
  type GroupAgentCard,
} from '../mock/groupAgentSetup';
import type { BlockContext } from './AskEzyBlocks';

type Question = Extract<AskBlock, { type: 'question' }>;

/**
 * Proposed (ask-ezy-group-agent): Ask Ezy sets up an AI agent for one WhatsApp group. The question with choices is
 * the app's own block (`AskEzySetupBlocks.tsx#QuestionBlock`, copied); the Group agent card is new. Nothing is saved
 * until Apply, and Apply creates the agent switched off.
 */

/** One question with tappable choices; a tap sends the choice as the person's next message. */
export function QuestionBlock({ block, ctx }: { block: Question; ctx: BlockContext }) {
  const answered = ctx.answered;
  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3"
      data-testid="ask-block-question"
    >
      {block.note && (
        <Banner tone={block.tone === 'error' ? 'danger' : 'warning'}>
          <p>{block.note}</p>
        </Banner>
      )}
      <p className="text-sm font-medium">{block.text}</p>
      <ul className="flex flex-wrap gap-2">
        {block.choices.map((choice) => {
          const chosen = answered === choice;
          return (
            <li key={choice} className="min-w-0">
              <Button
                variant="outline"
                size="sm"
                aria-pressed={answered !== null ? chosen : undefined}
                disabled={answered !== null || ctx.busy}
                className={cn(
                  'h-auto min-h-10 rounded-full px-4 py-1.5 text-left whitespace-normal pointer-coarse:min-h-11',
                  chosen && 'border-primary text-primary disabled:opacity-100',
                )}
                onClick={() => ctx.onAsk(choice)}
              >
                {choice}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/** A long text of the admin, shown as written: the first lines, then Show more. */
function LongText({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation('inbox');
  const [open, setOpen] = useState(false);
  const long = text.length > 280 || text.split('\n').length > 5;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      {/* The padding is on the box, the clamp on the text: a clamped paragraph with padding shows half of the next line. */}
      <div className="w-full rounded-md bg-muted px-3 py-2">
        <p
          className={cn(
            'text-sm [overflow-wrap:anywhere] whitespace-pre-wrap',
            long && !open && 'line-clamp-5',
          )}
          data-testid="group-agent-text"
        >
          {text}
        </p>
      </div>
      {long && (
        <Button
          variant="link"
          size="sm"
          className="h-auto min-h-9 px-0 pointer-coarse:min-h-11"
          aria-expanded={open}
          aria-label={
            open
              ? t('askEzy.groupAgent.showLessOf', { what: label })
              : t('askEzy.groupAgent.showMoreOf', { what: label })
          }
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t('askEzy.groupAgent.showLess') : t('askEzy.groupAgent.showMore')}
        </Button>
      )}
    </div>
  );
}

function Part({
  title,
  meta,
  children,
}: {
  title: string;
  meta?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
        <span className="font-medium">{title}</span>
        {meta && <span>{meta}</span>}
      </p>
      {children}
    </div>
  );
}

export function GroupAgentProposalBlock({
  block,
  ctx,
}: {
  block: GroupAgentCard;
  ctx: BlockContext;
}) {
  const { t } = useTranslation('inbox');
  const { agents } = useMockAgents();
  const state = useCardState(block);
  const { status, busy, error } = state;
  const applied = status === 'applied';
  // Apply, Discard and Undo replace the button that had focus: keep focus on this card.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(status);
  useEffect(() => {
    if (shown.current === status) return;
    shown.current = status;
    heading.current?.focus();
  }, [status]);
  const characters = (n: number) =>
    t('askEzy.groupAgent.characters', { count: n, formatted: n.toLocaleString() });

  return (
    <section
      className="flex min-w-0 scroll-mt-2 flex-col gap-3 rounded-lg border bg-card p-3"
      data-testid="ask-block-group-agent"
      data-change-id={block.id}
      data-status={busy ? 'busy' : error ? 'error' : status}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <h3
          ref={heading}
          tabIndex={-1}
          className="min-w-0 text-sm font-semibold break-words outline-none"
        >
          {block.name}
        </h3>
        <Badge variant="secondary" className="shrink-0 uppercase">
          {t('askEzy.groupAgent.tag')}
        </Badge>
      </header>

      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <Row label={t('askEzy.groupAgent.number')}>
          {block.inboxNumber
            ? t('askEzy.groupAgent.numberValue', {
                name: block.inboxName,
                number: block.inboxNumber,
              })
            : block.inboxName}
        </Row>
        <Row label={t('askEzy.groupAgent.group')}>
          {block.groupName}
          {block.groupMembers != null && (
            <span className="text-muted-foreground">
              {' · '}
              {t('askEzy.groupAgent.members', { count: block.groupMembers })}
            </span>
          )}
        </Row>
        <Row label={t('askEzy.groupAgent.listen')}>
          {block.listen ? t('askEzy.groupAgent.listenOn') : t('askEzy.groupAgent.listenOff')}
        </Row>
        <Row label={t('askEzy.groupAgent.direct')}>{t('askEzy.groupAgent.directOff')}</Row>
      </dl>

      {!applied && (
        <>
          <Part
            title={t('askEzy.groupAgent.instructions')}
            meta={characters([...block.instructions].length)}
          >
            <LongText text={block.instructions} label={t('askEzy.groupAgent.instructions')} />
          </Part>
          {block.handoffRules && (
            <Part
              title={t('askEzy.groupAgent.handoff')}
              meta={characters([...block.handoffRules].length)}
            >
              <LongText text={block.handoffRules} label={t('askEzy.groupAgent.handoff')} />
            </Part>
          )}
          <Part
            title={t('askEzy.groupAgent.context')}
            meta={
              block.items.length
                ? t('askEzy.groupAgent.items', { count: block.items.length })
                : undefined
            }
          >
            {block.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('askEzy.groupAgent.noItems')}</p>
            ) : (
              <ul
                className="flex flex-col divide-y rounded-md border"
                data-testid="group-agent-items"
              >
                {block.items.map((item) => (
                  <li key={item.name} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-sm">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="min-w-0 font-medium break-words">{item.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {characters(item.characters)}
                      </span>
                    </span>
                    <span className="line-clamp-2 text-muted-foreground [overflow-wrap:anywhere] whitespace-pre-wrap">
                      {item.preview}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Part>
          <p className="text-xs text-muted-foreground">{t('askEzy.groupAgent.tools')}</p>
          <p className="text-xs text-muted-foreground">
            {block.removable
              ? t('askEzy.groupAgent.startsOff')
              : t('askEzy.groupAgent.startsOffKept')}
          </p>
        </>
      )}

      <div className="flex flex-col gap-2">
        {error && (
          <div data-change-result>
            <Banner
              tone="warning"
              title={applied ? t('askEzy.groupAgent.notUndone') : t('askEzy.change.conflictTitle')}
            >
              <p>{error}</p>
              {!applied && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" className="pointer-coarse:min-h-11" onClick={ctx.onAskAgain}>
                    <RotateCcw aria-hidden />
                    {t('askEzy.errors.askAgain')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="pointer-coarse:min-h-11"
                    onClick={() => discardGroupAgent(block.id)}
                  >
                    <X aria-hidden />
                    {t('askEzy.change.discard')}
                  </Button>
                </div>
              )}
            </Banner>
          </div>
        )}
        {status === 'proposed' && !error && (
          <>
            {state.undone && (
              <p className="text-sm text-muted-foreground" data-change-result>
                {t('askEzy.groupAgent.undone')}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => void applyGroupAgent(block.id)}
              >
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
                {busy ? t('askEzy.groupAgent.applying') : t('askEzy.change.apply')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => discardGroupAgent(block.id)}
              >
                <X aria-hidden />
                {t('askEzy.change.discard')}
              </Button>
            </div>
          </>
        )}
        {applied && (
          <div className="flex flex-col gap-2 text-sm" data-change-result>
            <p className="text-success">
              {block.removable
                ? t('askEzy.groupAgent.created')
                : t('askEzy.groupAgent.createdKept')}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {state.agentId && (
                <Button asChild size="sm" className="pointer-coarse:min-h-11">
                  <Link
                    to={`/admin/members/ai/${encodeURIComponent(state.agentId)}`}
                    onClick={ctx.onNavigate}
                  >
                    {t('askEzy.groupAgent.openAgent')}
                  </Link>
                </Button>
              )}
              {block.removable && (
                <Button
                  size="sm"
                  variant="outline"
                  className="pointer-coarse:min-h-11"
                  disabled={busy}
                  onClick={() => void undoGroupAgent(block.id, agents)}
                >
                  <Undo2 aria-hidden />
                  {t('askEzy.change.undo')}
                </Button>
              )}
            </div>
          </div>
        )}
        {status === 'discarded' && (
          <div className="flex flex-wrap items-center gap-2 text-sm" data-change-result>
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:min-h-11"
              onClick={() => showGroupAgentAgain(block.id)}
            >
              <RotateCcw aria-hidden />
              {t('askEzy.change.showAgain')}
            </Button>
            <span className="text-muted-foreground">{t('askEzy.change.discardedNote')}</span>
          </div>
        )}
      </div>
    </section>
  );
}
