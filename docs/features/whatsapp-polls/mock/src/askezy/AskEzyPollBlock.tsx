import { useTranslation } from 'react-i18next';
import type { AskEzyBlock as AskBlock } from '@ezychat/shared';
import { encodeJid } from '../lib/jid';
import type { BlockContext } from './AskEzyBlocks';
import { CardActions, CardFrame, PageLink, Row } from './AskEzySetupBlocks';

/**
 * Proposed (whatsapp-polls): Ask Ezy's poll card, for every signed-in person: the poll as it will look and its
 * chat. Nothing is sent until Send poll; it goes out in the person's name and has no Undo (delete it in the chat).
 */
export function PollProposalBlock({
  block,
  ctx,
}: Readonly<{ block: Extract<AskBlock, { type: 'poll_proposal' }>; ctx: BlockContext }>) {
  const { t } = useTranslation('inbox');
  const state = ctx.changes[block.id] ?? { status: block.status };
  const chat = block.chatName
    ? block.chatEnding
      ? t('askEzy.setup.chatWithEnding', { name: block.chatName, ending: block.chatEnding })
      : block.chatName
    : block.chatEnding
      ? t('askEzy.setup.chatUnnamed', { ending: block.chatEnding })
      : t('askEzy.setup.chatNoName');
  return (
    <CardFrame
      id={block.id}
      title={block.question}
      tag={t('poll.poll')}
      testId={`ask-block-poll-${block.id}`}
    >
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <Row label={t('askEzy.setup.sendTo')}>{chat}</Row>
        <Row label={t('poll.answers')}>
          <ul className="list-disc pl-4">
            {block.options.map((option) => (
              <li key={option}>{option}</li>
            ))}
          </ul>
          <span className="text-xs text-muted-foreground">
            {block.multiple ? t('poll.selectMany') : t('poll.selectOne')}
          </span>
        </Row>
      </dl>
      {state.status === 'proposed' && (
        <p className="text-xs text-muted-foreground">{t('askEzy.poll.notSent')}</p>
      )}
      <CardActions
        id={block.id}
        state={state}
        ctx={ctx}
        paired={false}
        undo={false}
        applyLabel={t('poll.send')}
        appliedNote={t('askEzy.poll.sent')}
        links={
          <PageLink to={`/chats/${encodeJid(block.jid)}`} ctx={ctx}>
            {t('askEzy.poll.openChat')}
          </PageLink>
        }
      />
    </CardFrame>
  );
}
