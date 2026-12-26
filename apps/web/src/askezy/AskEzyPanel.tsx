import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  ArrowUp,
  Check,
  CheckCheck,
  Copy,
  ImagePlus,
  Pencil,
  CornerDownRight,
  Loader2,
  BotMessageSquare,
  MessageSquarePlus,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useMediaQuery } from '@/lib/use-media-query';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { Banner } from '@/components/app';
import { cn } from '@/lib/utils';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage } from '@/api/client';
import { refreshAiSetup } from '@/api/ai';
import { useAuth } from '../auth/AuthProvider';
import {
  ASK_EZY_ADMIN_QUESTION_CHARACTERS,
  ASK_EZY_HISTORY_TURN_CHARACTERS,
  ASK_EZY_QUESTION_CHARACTERS,
} from '@ezychat/shared';
import type {
  AskEzyAnswer as AskAnswer,
  AskEzyBlock as AskBlock,
  AskEzyStep,
  AskEzyTurn,
} from '@ezychat/shared';
import { askEzy, askEzyChange, getAskEzyStatus } from './api';
import { AskEzyBlock, type ChangeState } from './AskEzyBlocks';
import {
  MAX_PICTURES,
  PICTURE_ACCEPT,
  PictureTray,
  QuestionPictures,
  readPictures,
  releasePictures,
  type Picture,
  type PictureProblem,
} from './AskEzyPictures';
import { useAskEzy, type AskEzyRequest } from './AskEzyContext';

type Turn =
  | { role: 'user'; id: number; text: string; pictures?: Picture[] }
  | { role: 'ezy'; id: number; answer: AskAnswer; request: AskEzyRequest }
  | { role: 'error'; id: number; code: string; retry: AskEzyRequest; steps: AskEzyStep[] };

/** The box takes an admin's long setup message (a new agent's texts); everyone else keeps the short limit. */
const maxChars = (isAdmin: boolean) =>
  isAdmin ? ASK_EZY_ADMIN_QUESTION_CHARACTERS : ASK_EZY_QUESTION_CHARACTERS;
/** Earlier turns sent with a question (the server accepts 12). */
const HISTORY_TURNS = 12;

/**
 * An answer as the server reads it back: its text, plus one line per question or setup card so the next turn
 * knows what was asked and proposed (a tapped choice answers that question). The server trusts none of it:
 * proposals are looked up by id in its own store.
 */
function answerForHistory(answer: AskAnswer, changes: Record<string, ChangeState>): string {
  const lines = [answer.text];
  for (const b of answer.blocks) {
    const status = 'id' in b ? (changes[b.id]?.status ?? ('status' in b ? b.status : '')) : '';
    if (b.type === 'question') lines.push(`[Asked: ${b.text} Choices: ${b.choices.join(' | ')}]`);
    if (b.type === 'setup_note')
      lines.push(
        '[The new agent was left out: it needs its scheduled task (what, to which chat, when)]',
      );
    if (b.type === 'agent_proposal')
      lines.push(`[New agent card "${b.name}", agentProposalId ${b.id}, ${status}]`);
    if (b.type === 'group_agent_proposal')
      lines.push(
        `[Group agent card "${b.name}" for ${b.groupName}, groupAgentProposalId ${b.id}, ${status}]`,
      );
    if (b.type === 'task_proposal')
      lines.push(
        `[Scheduled task card "${b.name}" for ${b.agent} to ${b.chatName ?? 'Chat'}${b.chatEnding ? ` (…${b.chatEnding})` : ''} at ${b.time} ${b.dayRule}, ${status}]`,
      );
    if (b.type === 'poll_proposal')
      lines.push(
        `[Poll card "${b.question}" (${b.options.join(' | ')}) to ${b.chatName ?? 'Chat'}, ${status === 'applied' ? 'sent' : status}]`,
      );
  }
  return lines.join('\n').slice(0, 4000);
}

/** The conversation so far, as the server reads it. */
function historyOf(
  turns: Turn[],
  changes: Record<string, ChangeState>,
  isAdmin: boolean,
): AskEzyTurn[] {
  // An admin's own question goes back whole: it can hold a new agent's texts (the server keeps 4,000 for others).
  const userLimit = isAdmin ? ASK_EZY_HISTORY_TURN_CHARACTERS : 4000;
  const out: AskEzyTurn[] = [];
  for (const turn of turns) {
    // A picture goes to the model only with its own question: later turns carry a note (owner 2026-11-27).
    if (turn.role === 'user')
      out.push({
        role: 'user',
        text: (turn.pictures?.length
          ? `${turn.text}\n[${turn.pictures.length} picture(s) were attached to this question; not sent again]`
          : turn.text
        ).slice(0, userLimit),
      });
    else if (turn.role === 'ezy')
      out.push({ role: 'assistant', text: answerForHistory(turn.answer, changes) });
  }
  return out.slice(-HISTORY_TURNS);
}

const STEP_KEYS = [
  'list_chats',
  'get_chat',
  'get_messages',
  'get_stats',
  'get_activity',
  'list_ai_agents',
  'get_ai_agent_setup',
  'get_ai_context_item',
  'get_ai_setup_history',
  'get_ai_setup_version',
  'edit_ai_setup_text',
  'try_ai_reply',
  'propose_ai_setup_change',
  'list_scheduled_tasks',
  'propose_agent',
  'propose_group_agent',
  'propose_scheduled_task',
  'propose_scheduled_task_edit',
  'pictures',
] as const;
type StepKey = (typeof STEP_KEYS)[number] | 'other';

/** "inbox statistics", "12 chats": what one tool read, in the user's language. */
function stepLabel(t: TFunction<'inbox'>, step: AskEzyStep): string {
  const key: StepKey = (STEP_KEYS as readonly string[]).includes(step.key)
    ? (step.key as StepKey)
    : 'other';
  return t(`askEzy.read.${key}`, { count: step.count ?? 0 });
}

/** Desktop pointer: put the cursor back in the box (never on a phone, where it would open the keyboard). */
const finePointer = () => window.matchMedia?.('(pointer: fine)').matches ?? false;

function Suggestions({ items, onPick }: { items: string[]; onPick: (q: string) => void }) {
  return (
    <ul className="flex flex-col items-start gap-1.5">
      {items.map((q) => (
        <li key={q}>
          <Button
            variant="outline"
            size="sm"
            className="h-auto min-h-9 justify-start rounded-md py-1.5 text-left whitespace-normal pointer-coarse:min-h-11"
            onClick={() => onPick(q)}
          >
            <CornerDownRight className="text-muted-foreground" aria-hidden />
            {q}
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** A warning or info message with its action under the text (so a phone never squeezes the text). */
function Notice({
  tone,
  title,
  body,
  action,
  testId,
}: {
  tone: 'info' | 'warning';
  title: string;
  body: string;
  action?: React.ReactNode;
  testId?: string;
}) {
  return (
    <div data-testid={testId}>
      <Banner tone={tone} title={title}>
        <p>{body}</p>
        {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </Banner>
    </div>
  );
}

/** Plain text of an answer for the clipboard: the text, then each block in short lines. */
function answerAsText(answer: AskAnswer): string {
  const lines = [answer.text];
  for (const b of answer.blocks) {
    if (b.type === 'stats')
      lines.push(
        ...b.items.map((i) => `${i.label}: ${i.value}${i.change ? ` (${i.change})` : ''}`),
      );
    if (b.type === 'bars') lines.push(b.title, ...b.rows.map((r) => `- ${r.label}: ${r.count}`));
    if (b.type === 'chats')
      lines.push(b.title, ...b.chats.map((c) => `- ${c.name} (${c.wait}): ${c.preview}`));
    if (b.type === 'customer')
      lines.push(b.name, ...b.points.map((p) => `- ${p}`), `Next: ${b.next}`);
    if (b.type === 'heatmap' && b.finding) lines.push(b.finding);
    if (b.type === 'question') lines.push(b.text, ...b.choices.map((c) => `- ${c}`));
    if (b.type === 'group_agent_proposal')
      lines.push(`${b.name}: ${b.groupName} (${b.inboxName})`, b.instructions);
    if (b.type === 'poll_proposal') lines.push(b.question, ...b.options.map((o) => `- ${o}`));
  }
  return lines.join('\n');
}

export function AskEzyPanel() {
  const { t } = useTranslation('inbox');
  const { user, isAdmin } = useAuth();
  const { open, closePanel, takePending } = useAskEzy();
  /** From 1280 px the panel docks beside the page (no overlay) so the chat it talks about stays usable. */
  const docked = useMediaQuery('(min-width: 1280px)');
  useEffect(() => {
    const root = document.documentElement;
    if (open && docked) root.dataset.askEzy = 'docked';
    else delete root.dataset.askEzy;
    return () => {
      delete root.dataset.askEzy;
    };
  }, [open, docked]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [scope, setScope] = useState<{ jid: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<AskEzyStep[]>([]);
  const [status, setStatus] = useState('');
  const [connected, setConnected] = useState(true);
  const [changes, setChanges] = useState<Record<string, ChangeState>>({});
  // Pictures waiting in the box, a refusal, and whether the Ask Ezy model reads pictures.
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [pictureProblem, setPictureProblem] = useState<PictureProblem | null>(null);
  const [picturesOk, setPicturesOk] = useState(true);
  const [picturesNote, setPicturesNote] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /** The pictures now in the box, read synchronously by addPictures (state may be stale between two pastes). */
  const picturesRef = useRef<Picture[]>([]);
  picturesRef.current = pictures;
  const addPictures = async (files: File[]) => {
    if (!files.length) return;
    if (!picturesOk) {
      setPicturesNote(true);
      return;
    }
    const read = await readPictures(files, picturesRef.current.length);
    // Two quick pastes may both read before either is added: keep the first MAX_PICTURES, free the rest.
    const all = [...picturesRef.current, ...read.pictures];
    const kept = all.slice(0, MAX_PICTURES);
    releasePictures(all.slice(MAX_PICTURES));
    picturesRef.current = kept;
    setPictures(kept);
    setPictureProblem(all.length > MAX_PICTURES ? 'count' : read.problem);
    if (read.pictures.length) setStatus(t('askEzy.pictures.added', { count: kept.length }));
  };
  const abort = useRef<AbortController | null>(null);
  const doneSteps = useRef<AskEzyStep[]>([]);
  const nextId = useRef(1);
  const turnRefs = useRef(new Map<number, HTMLLIElement>());
  const bodyRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  const send = async (request: AskEzyRequest) => {
    const sentPictures = request.pictures ?? [];
    // A picture without words asks the default question (owner 2026-11-27).
    const question =
      request.question.trim() || (sentPictures.length ? t('askEzy.pictures.defaultQuestion') : '');
    if (!question || busy) return;
    const chatJid = request.chatJid ?? scope?.jid ?? null;
    const userTurn = nextId.current++;
    setTurns((v) => [...v, { role: 'user', id: userTurn, text: question, pictures: sentPictures }]);
    setDraft('');
    setPictures([]);
    setPictureProblem(null);
    setSteps([]);
    doneSteps.current = [];
    setBusy(true);
    setStatus(t('askEzy.working'));
    const controller = new AbortController();
    abort.current = controller;
    try {
      const answer = await askEzy(
        {
          question,
          history: historyOf(turns, changes, isAdmin),
          chatJid,
          ...(sentPictures.length
            ? { pictures: sentPictures.map((p) => ({ base64: p.base64 })) }
            : {}),
        },
        (step) => {
          doneSteps.current = [...doneSteps.current, step];
          setSteps(doneSteps.current);
        },
        controller.signal,
      );
      const id = nextId.current++;
      // A newer group agent card replaces the open ones before it (the server discards them too).
      if (answer.blocks.some((b) => b.type === 'group_agent_proposal')) {
        const earlier = turns.flatMap((turn) =>
          turn.role === 'ezy'
            ? turn.answer.blocks.filter((b) => b.type === 'group_agent_proposal')
            : [],
        );
        setChanges((c) => {
          const next = { ...c };
          for (const b of earlier)
            if ((c[b.id]?.status ?? b.status) === 'proposed') next[b.id] = { status: 'discarded' };
          return next;
        });
      }
      setTurns((v) => [
        ...v,
        { role: 'ezy', id, answer, request: { question, chatJid, pictures: sentPictures } },
      ]);
      setStatus(t('askEzy.readyWith', { first: answer.text.split(/(?<=[.!?])\s/)[0] }));
      // A new answer opens at its first line, not at its end (long answers start with the summary).
      requestAnimationFrame(() =>
        turnRefs.current.get(userTurn)?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
      );
      if (finePointer()) boxRef.current?.focus({ preventScroll: true });
    } catch (e) {
      const code = controller.signal.aborted
        ? 'stopped'
        : e instanceof ApiError
          ? e.code
          : 'ai_unavailable';
      if (code === 'ai_not_connected') setConnected(false);
      setTurns((v) => [
        ...v,
        {
          role: 'error',
          id: nextId.current++,
          code,
          retry: { question, chatJid, pictures: sentPictures },
          steps: doneSteps.current,
        },
      ]);
      setStatus(code === 'stopped' ? t('askEzy.errors.stopped') : t('askEzy.errors.short'));
    } finally {
      setBusy(false);
      abort.current = null;
    }
  };

  /** Brings a change card's result (applied, not applied) into view, also on a phone. */
  const revealChange = (id: string) =>
    requestAnimationFrame(() =>
      bodyRef.current
        ?.querySelector(`[data-change-id="${id}"] [data-change-result]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
    );

  const queryClient = useQueryClient();
  const onChange = async (id: string, action: 'apply' | 'discard' | 'undo') => {
    setChanges((c) => ({
      ...c,
      [id]: {
        ...(c[id] ?? { status: 'proposed' }),
        busy: true,
        error: null,
        errorCode: undefined,
        undone: false,
      },
    }));
    try {
      const r = await askEzyChange(id, action);
      setChanges((c) => {
        const next: Record<string, ChangeState> = {
          ...c,
          [id]: {
            status: r.status,
            version: r.version,
            agentId: r.agentId,
            taskId: r.taskId,
            nextRunAt: r.nextRunAt,
            agentOn: r.agentOn,
            // "Apply both": the new agent was made, its task was not saved.
            error: r.failed ? r.failed.message : null,
            // Undo of an applied card took back what Apply made.
            undone: action === 'undo' && c[id]?.status === 'applied' && r.status === 'proposed',
          },
        };
        for (const rel of r.related ?? [])
          next[rel.id] = {
            status: rel.status,
            ...(rel.status === 'applied' && r.agentId ? { agentId: r.agentId } : {}),
          };
        return next;
      });
      // An open agent page (or list) shows the saved setup at once, not the texts from before.
      if (action !== 'discard') refreshAiSetup(queryClient);
      if (action === 'apply')
        setStatus(r.failed ? r.failed.message : t('askEzy.change.appliedStatus'));
    } catch (e) {
      const message =
        e instanceof ApiError && e.code === 'setup_changed'
          ? t('askEzy.change.conflict')
          : e instanceof ApiError && e.code === 'change_not_found'
            ? t('askEzy.change.expired')
            : errorMessage(e);
      setChanges((c) => ({
        ...c,
        [id]: {
          ...(c[id] ?? { status: 'proposed' }),
          busy: false,
          error: message,
          ...(e instanceof ApiError ? { errorCode: e.code } : {}),
        },
      }));
      setStatus(message);
    }
    revealChange(id);
  };

  useEffect(() => {
    if (!open) return;
    getAskEzyStatus()
      .then((s) => {
        setConnected(s.connected);
        setPicturesOk(s.pictures);
      })
      .catch(() => setConnected(true));
    const pending = takePending();
    if (pending?.chatJid && pending.chatName)
      setScope({ jid: pending.chatJid, name: pending.chatName });
    if (pending?.question) void send(pending);
    // On a phone the keyboard would cover the starter questions: focus the box only with a mouse.
    else if (finePointer()) setTimeout(() => boxRef.current?.focus(), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Proposed or applied changes in this conversation: clearing it loses their cards (Undo stays in Setup history). */
  const openChanges = turns.some(
    (turn) =>
      turn.role === 'ezy' &&
      turn.answer.blocks.some(
        (b) =>
          (b.type === 'change' ||
            b.type === 'agent_proposal' ||
            b.type === 'task_proposal' ||
            b.type === 'group_agent_proposal' ||
            b.type === 'poll_proposal') &&
          (changes[b.id]?.status ?? b.status) !== 'discarded',
      ),
  );
  const [confirmNew, setConfirmNew] = useState(false);
  const newChat = () => {
    abort.current?.abort();
    setTurns((v) => {
      for (const turn of v)
        if (turn.role === 'user' && turn.pictures) releasePictures(turn.pictures);
      return [];
    });
    setScope(null);
    setDraft('');
    setSteps([]);
    setChanges({});
    releasePictures(pictures);
    setPictures([]);
    setPictureProblem(null);
    setPicturesNote(false);
    boxRef.current?.focus();
  };

  const firstName = user?.displayName?.split(' ')[0] ?? '';
  const starters = isAdmin
    ? [
        t('askEzy.starters.week'),
        t('askEzy.starters.waiting'),
        t('askEzy.starters.handoffs'),
        t('askEzy.starters.fix'),
        t('askEzy.starters.busy'),
        t('askEzy.starters.groupAgent'),
      ]
    : [t('askEzy.starters.waiting'), t('askEzy.starters.latest'), t('askEzy.starters.handoffs')];

  const errorText = (code: string) => {
    switch (code) {
      case 'ai_timeout':
        return { title: t('askEzy.errors.timeout'), body: t('askEzy.errors.timeoutBody') };
      case 'ai_expired':
        return {
          title: t('askEzy.errors.expired'),
          body: isAdmin ? t('askEzy.errors.expiredAdmin') : t('askEzy.errors.expiredMember'),
        };
      case 'picture_too_large':
        return { title: t('askEzy.pictures.errorSize'), body: t('askEzy.pictures.errorSizeBody') };
      case 'picture_type':
        return { title: t('askEzy.pictures.errorType'), body: t('askEzy.pictures.errorTypeBody') };
      case 'rate_limited':
        return { title: t('askEzy.errors.busy'), body: t('askEzy.errors.busyBody') };
      default:
        return { title: t('askEzy.errors.unavailable'), body: t('askEzy.errors.unavailableBody') };
    }
  };

  const settingsButton = (primary: boolean) => (
    <Button
      asChild
      size="sm"
      variant={primary ? 'default' : 'outline'}
      className="pointer-coarse:min-h-11"
      onClick={closePanel}
    >
      <Link to="/admin/settings/ai">{t('askEzy.errors.openSettings')}</Link>
    </Button>
  );

  /** Where an admin picks a model that reads pictures (Settings → AI → AI models). */
  const modelsButton = (
    <Button
      asChild
      size="sm"
      variant="outline"
      className="pointer-coarse:min-h-11"
      onClick={closePanel}
    >
      <Link to="/admin/settings/ai">{t('askEzy.pictures.openModels')}</Link>
    </Button>
  );

  /** The whole empty view when nothing can be asked yet: what to do first, nothing to ask. */
  const setupFirst = (
    <div className="flex flex-col gap-3" data-testid="ask-ezy-setup">
      <p className="text-lg font-semibold">{t('askEzy.noConnection.title')}</p>
      <p className="text-sm text-muted-foreground">{t('askEzy.noConnection.what')}</p>
      <p className="text-sm text-muted-foreground">
        {isAdmin ? t('askEzy.noConnection.admin') : t('askEzy.noConnection.member')}
      </p>
      {isAdmin && <div>{settingsButton(true)}</div>}
    </div>
  );

  return (
    <Sheet open={open} modal={!docked} onOpenChange={(v) => !v && closePanel()}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[480px] xl:max-w-[400px]"
        data-testid="ask-ezy-panel"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          // A phone can deliver the opening tap's pointerdown after the panel is open: a tap on an Ask
          // Ezy button is never "outside" (it would close the panel it just opened).
          const onTrigger =
            e.target instanceof Element && e.target.closest('[data-ask-ezy-trigger]') !== null;
          if (docked || onTrigger) e.preventDefault();
        }}
      >
        <header className="safe-top flex items-center gap-1 border-b py-2 pr-2 pl-4 sm:py-3">
          <div className="min-w-0 flex-1">
            <SheetTitle className="flex items-center gap-2 text-base">
              <BotMessageSquare className="size-4 text-primary" aria-hidden />
              {t('askEzy.title')}
            </SheetTitle>
            <SheetDescription className="text-xs max-sm:sr-only">
              {isAdmin ? t('askEzy.subtitleAdmin') : t('askEzy.subtitleMember')}
            </SheetDescription>
          </div>
          {turns.length > 0 && (
            <Button
              variant="ghost"
              size="touch"
              onClick={() => (openChanges ? setConfirmNew(true) : newChat())}
              className="text-muted-foreground"
            >
              <MessageSquarePlus aria-hidden />
              <span className="max-sm:sr-only">{t('askEzy.newChat')}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-touch"
            onClick={closePanel}
            aria-label={t('askEzy.close')}
          >
            <X aria-hidden />
          </Button>
        </header>

        <AlertDialog open={confirmNew} onOpenChange={setConfirmNew}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('askEzy.newConfirm.title')}</AlertDialogTitle>
              <AlertDialogDescription>{t('askEzy.newConfirm.body')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('askEzy.newConfirm.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setConfirmNew(false);
                  newChat();
                }}
              >
                {t('askEzy.newConfirm.confirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <p className="sr-only" role="status" aria-live="polite">
          {status}
        </p>

        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {turns.length === 0 && !busy && (
            <>
              {connected ? (
                <div className="flex flex-col gap-3" data-testid="ask-ezy-empty">
                  <p className="text-lg font-semibold">{t('askEzy.hello', { name: firstName })}</p>
                  <p className="text-sm text-muted-foreground">
                    {isAdmin ? t('askEzy.introAdmin') : t('askEzy.introMember')}
                  </p>
                  <p className="text-sm font-medium text-muted-foreground">{t('askEzy.tryOne')}</p>
                  <Suggestions items={starters} onPick={(q) => void send({ question: q })} />
                  <p className="text-xs text-muted-foreground">{t('askEzy.pictures.emptyHint')}</p>
                </div>
              ) : (
                setupFirst
              )}
            </>
          )}
          <ol className="flex flex-col gap-5">
            {turns.map((turn, index) => (
              <li
                key={turn.id}
                ref={(el) => {
                  if (el) turnRefs.current.set(turn.id, el);
                  else turnRefs.current.delete(turn.id);
                }}
                className="flex min-w-0 scroll-mt-2 flex-col gap-2"
              >
                {turn.role === 'user' && (
                  <>
                    {turn.pictures && turn.pictures.length > 0 && (
                      <QuestionPictures pictures={turn.pictures} />
                    )}
                    <p className="max-w-[85%] self-end rounded-lg rounded-br-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
                      {turn.text}
                    </p>
                  </>
                )}
                {turn.role === 'ezy' && (
                  <AnswerView
                    answer={turn.answer}
                    isAdmin={isAdmin}
                    scopeJid={scope?.jid ?? null}
                    changes={changes}
                    onChange={(id, a) => void onChange(id, a)}
                    onNavigate={() => window.innerWidth < 768 && closePanel()}
                    onAsk={(q) => void send({ question: q })}
                    onAskAgain={() => void send(turn.request)}
                    answered={(() => {
                      const next = turns[index + 1];
                      return next?.role === 'user' ? next.text : null;
                    })()}
                    busy={busy}
                  />
                )}
                {turn.role === 'error' &&
                  (turn.code === 'pictures_unavailable' ? (
                    <Notice
                      tone="info"
                      testId="ask-ezy-error"
                      title={t('askEzy.pictures.unavailable')}
                      body={
                        isAdmin
                          ? t('askEzy.pictures.unavailableAdmin')
                          : t('askEzy.pictures.unavailableMember')
                      }
                      action={
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="pointer-coarse:min-h-11"
                            onClick={() => void send({ ...turn.retry, pictures: [] })}
                            disabled={busy}
                          >
                            {t('askEzy.pictures.askWithout')}
                          </Button>
                          {isAdmin && modelsButton}
                        </>
                      }
                    />
                  ) : turn.code === 'ai_not_connected' ? (
                    <Notice
                      tone="info"
                      testId="ask-ezy-error"
                      title={t('askEzy.noConnection.title')}
                      body={
                        isAdmin ? t('askEzy.noConnection.admin') : t('askEzy.noConnection.member')
                      }
                      action={isAdmin ? settingsButton(true) : undefined}
                    />
                  ) : turn.code === 'stopped' ? (
                    <div
                      className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
                      data-testid="ask-ezy-stopped"
                    >
                      <span>
                        {t('askEzy.errors.stopped')} {t('askEzy.errors.stoppedBody')}
                        {turn.steps.length > 0 && (
                          <span className="block text-xs">
                            {t('askEzy.steps', {
                              steps: turn.steps.map((st) => stepLabel(t, st)).join(' · '),
                            })}
                          </span>
                        )}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="pointer-coarse:min-h-11"
                        onClick={() => void send(turn.retry)}
                        disabled={busy}
                      >
                        <RotateCcw aria-hidden />
                        {t('askEzy.errors.askAgain')}
                      </Button>
                    </div>
                  ) : (
                    <Notice
                      tone="warning"
                      testId="ask-ezy-error"
                      title={errorText(turn.code).title}
                      body={errorText(turn.code).body}
                      action={
                        turn.code === 'ai_expired' ? (
                          isAdmin ? (
                            settingsButton(true)
                          ) : undefined
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="pointer-coarse:min-h-11"
                              onClick={() => void send(turn.retry)}
                              disabled={busy}
                            >
                              <RotateCcw aria-hidden />
                              {t('askEzy.errors.retry')}
                            </Button>
                            {turn.code === 'ai_unavailable' && isAdmin && (
                              <Button
                                asChild
                                size="sm"
                                variant="outline"
                                className="pointer-coarse:min-h-11"
                                onClick={closePanel}
                              >
                                <Link to="/admin/settings/ai">
                                  {t('askEzy.errors.checkSettings')}
                                </Link>
                              </Button>
                            )}
                            {turn.code === 'ai_timeout' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="pointer-coarse:min-h-11"
                                onClick={() => {
                                  setDraft(turn.retry.question);
                                  boxRef.current?.focus();
                                }}
                              >
                                <Pencil aria-hidden />
                                {t('askEzy.errors.editQuestion')}
                              </Button>
                            )}
                          </>
                        )
                      }
                    />
                  ))}
              </li>
            ))}
          </ol>
          {busy && (
            <div className="mt-4 flex flex-col gap-1.5" data-testid="ask-ezy-thinking">
              <p className="flex items-center gap-2 text-sm">
                <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
                {t('askEzy.working')}
              </p>
              <ul className="flex flex-col gap-1 pl-6 text-sm text-muted-foreground">
                {steps.map((s, i) => (
                  <li key={`${i}-${s.key}`} className="flex items-center gap-1.5">
                    <Check className="size-3 text-success" aria-hidden />
                    {t('askEzy.reading', { what: stepLabel(t, s) })}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <form
          className={cn(
            'safe-bottom relative flex flex-col gap-1.5 border-t px-4 pt-3 pb-3',
            dragging && 'bg-primary/5',
          )}
          onSubmit={(e) => {
            e.preventDefault();
            void send({ question: draft, pictures });
          }}
          onDragOver={(e) => {
            if (!connected || !e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDragging(false);
            void addPictures([...e.dataTransfer.files]);
          }}
        >
          {dragging && (
            <p className="pointer-events-none absolute inset-1 z-10 flex items-center justify-center rounded-md border-2 border-dashed border-primary bg-background/90 text-sm font-medium text-primary">
              {t('askEzy.pictures.drop')}
            </p>
          )}
          {picturesNote && (
            <Notice
              tone="info"
              testId="ask-ezy-pictures-unavailable"
              title={t('askEzy.pictures.unavailable')}
              body={
                isAdmin
                  ? t('askEzy.pictures.unavailableAdmin')
                  : t('askEzy.pictures.unavailableMember')
              }
              action={
                <>
                  {isAdmin && modelsButton}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="pointer-coarse:min-h-11"
                    onClick={() => setPicturesNote(false)}
                  >
                    {t('askEzy.pictures.gotIt')}
                  </Button>
                </>
              }
            />
          )}
          <PictureTray
            pictures={pictures}
            problem={pictureProblem}
            onRemove={(id) => {
              setPictures((v) => {
                releasePictures(v.filter((p) => p.id === id));
                return v.filter((p) => p.id !== id);
              });
              setPictureProblem(null);
              setStatus(t('askEzy.pictures.removed'));
            }}
          />
          {scope && (
            <p className="flex h-7 items-center gap-1 self-start rounded-md bg-muted pr-1 pl-2 text-xs">
              {t('askEzy.scope', { name: scope.name })}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="relative size-5 rounded-sm text-muted-foreground after:absolute after:-inset-3"
                onClick={() => setScope(null)}
                aria-label={t('askEzy.clearScope')}
              >
                <X className="size-3" aria-hidden />
              </Button>
            </p>
          )}
          <div className="flex items-end gap-2">
            <input
              ref={fileRef}
              type="file"
              accept={PICTURE_ACCEPT}
              multiple
              hidden
              data-testid="ask-ezy-picture-input"
              onChange={(e) => {
                void addPictures([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-touch"
              className="shrink-0 text-muted-foreground"
              disabled={!connected || busy}
              onClick={() => (picturesOk ? fileRef.current?.click() : setPicturesNote(true))}
              aria-label={t('askEzy.pictures.add')}
              title={t('askEzy.pictures.addHint')}
              data-testid="ask-ezy-attach"
            >
              <ImagePlus aria-hidden />
            </Button>
            <Textarea
              ref={boxRef}
              value={draft}
              maxLength={maxChars(isAdmin)}
              rows={1}
              disabled={!connected}
              placeholder={
                pictures.length
                  ? t('askEzy.pictures.placeholder')
                  : isAdmin
                    ? t('askEzy.placeholder')
                    : t('askEzy.placeholderMember')
              }
              aria-label={isAdmin ? t('askEzy.placeholder') : t('askEzy.placeholderMember')}
              className="max-h-40 min-h-11 resize-none"
              onChange={(e) => setDraft(e.target.value)}
              onPaste={(e) => {
                const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
                if (!files.length) return;
                e.preventDefault();
                void addPictures(files);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send({ question: draft, pictures });
                }
              }}
            />
            {busy ? (
              <Button
                type="button"
                variant="outline"
                size="touch"
                className="shrink-0"
                onClick={() => abort.current?.abort()}
              >
                <Square aria-hidden />
                {t('askEzy.stop')}
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-touch"
                className="shrink-0"
                disabled={(!draft.trim() && !pictures.length) || !connected}
                aria-label={t('askEzy.send')}
              >
                <ArrowUp aria-hidden />
              </Button>
            )}
          </div>
          <p
            className={cn(
              'text-xs text-muted-foreground',
              scope && 'max-sm:hidden',
              !connected && 'hidden',
            )}
          >
            <span className="sm:hidden">{t('askEzy.footerShort')}</span>
            <span className="max-sm:hidden">{t('askEzy.footer')}</span>
          </p>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function AnswerView({
  answer,
  isAdmin,
  scopeJid,
  changes,
  onChange,
  onNavigate,
  onAsk,
  onAskAgain,
  answered,
  busy,
}: {
  answer: AskAnswer;
  isAdmin: boolean;
  scopeJid: string | null;
  changes: Record<string, ChangeState>;
  onChange: (id: string, action: 'apply' | 'discard' | 'undo') => void;
  onNavigate: () => void;
  onAsk: (q: string) => void;
  onAskAgain: () => void;
  answered: string | null;
  busy: boolean;
}) {
  const { t } = useTranslation('inbox');
  const wide = window.matchMedia?.('(min-width: 640px)').matches ?? true;
  const saved = new Map<string, ChangeState['status']>();
  for (const b of answer.blocks)
    if (
      b.type === 'agent_proposal' ||
      b.type === 'task_proposal' ||
      b.type === 'group_agent_proposal' ||
      b.type === 'poll_proposal'
    )
      saved.set(b.id, b.status);
  const stateOf = (id: string): ChangeState =>
    changes[id] ?? { status: saved.get(id) ?? 'proposed' };
  // A new agent and the task that needs it: one "Apply both" (the server creates the agent first).
  const agentIds = new Set(
    answer.blocks.filter((b) => b.type === 'agent_proposal').map((b) => b.id),
  );
  const pairs = answer.blocks.flatMap((b) =>
    b.type === 'task_proposal' && b.dependsOn && agentIds.has(b.dependsOn)
      ? [{ task: b.id, agent: b.dependsOn }]
      : [],
  );
  // The task card's Undo removes both only while the task stands applied with its new agent.
  const linked = new Set(
    pairs.filter((p) => stateOf(p.task).status === 'applied').flatMap((p) => [p.task, p.agent]),
  );
  const open = pairs.filter((p) =>
    [p.task, p.agent].every((id) => {
      const state = stateOf(id);
      return state.status === 'proposed' && !state.error;
    }),
  );
  const paired = new Set(open.flatMap((p) => [p.task, p.agent]));
  const proposed = answer.blocks.filter(
    (b): b is Extract<AskBlock, { type: 'change' }> =>
      b.type === 'change' &&
      (changes[b.id]?.status ?? b.status) === 'proposed' &&
      !changes[b.id]?.error,
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answerAsText(answer));
      toast.success(t('askEzy.copied'));
    } catch {
      toast.error(t('askEzy.copyFailed'));
    }
  };
  // A question card already shows the question: do not print the same words above it again.
  const repeated = answer.blocks.some(
    (b) => b.type === 'question' && b.text.trim() === answer.text.trim(),
  );
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="ask-ezy-answer">
      {!repeated && (
        <p className="flex gap-2 text-sm">
          <BotMessageSquare className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>{answer.text}</span>
        </p>
      )}
      {answer.blocks.map((b, i) => (
        <AskEzyBlock
          key={i}
          block={b}
          ctx={{
            scopeJid,
            onNavigate,
            changes,
            onChange,
            onAskAgain,
            wide,
            onAsk,
            answered,
            busy,
            paired,
            linked,
          }}
        />
      ))}
      {open.map((p) => (
        <div key={p.task} className="flex flex-wrap gap-2" data-testid="ask-ezy-apply-both">
          <Button
            size="sm"
            className="pointer-coarse:min-h-11"
            disabled={changes[p.task]?.busy || changes[p.agent]?.busy}
            onClick={() => onChange(p.task, 'apply')}
          >
            <CheckCheck aria-hidden />
            {t('askEzy.setup.applyBoth')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="pointer-coarse:min-h-11"
            disabled={changes[p.task]?.busy || changes[p.agent]?.busy}
            onClick={() => {
              onChange(p.task, 'discard');
              onChange(p.agent, 'discard');
            }}
          >
            <X aria-hidden />
            {t('askEzy.change.discard')}
          </Button>
        </div>
      ))}
      {proposed.length > 1 && (
        <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/40 p-3">
          <p className="text-sm text-muted-foreground">
            {t('askEzy.change.applyAllNote', {
              count: proposed.length,
              agent: proposed[0]!.agent,
              titles: proposed.map((b) => b.title).join(', '),
            })}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="self-start pointer-coarse:min-h-11"
            onClick={() => proposed.forEach((b) => onChange(b.id, 'apply'))}
            data-testid="ask-ezy-apply-all"
          >
            <CheckCheck aria-hidden />
            {proposed.length === 2
              ? t('askEzy.change.applyBoth')
              : t('askEzy.change.applyAll', { count: proposed.length })}
          </Button>
        </div>
      )}
      {answer.steps.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {t('askEzy.steps', { steps: answer.steps.map((st) => stepLabel(t, st)).join(' · ') })}
        </p>
      )}
      {answer.followUps.length > 0 && <Suggestions items={answer.followUps} onPick={onAsk} />}
      {(answer.blocks.length > 0 || !isAdmin) && (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground pointer-coarse:min-h-11"
            onClick={() => void copy()}
          >
            <Copy aria-hidden />
            {isAdmin ? t('askEzy.copy') : t('askEzy.copyForAdmin')}
          </Button>
        </div>
      )}
    </div>
  );
}
