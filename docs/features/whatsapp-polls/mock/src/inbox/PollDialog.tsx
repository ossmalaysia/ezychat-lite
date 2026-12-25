import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SendHorizontal } from 'lucide-react';
import { POLL_LIMITS, type PollInput } from '@ezychat/shared';
import { ResponsiveDialog } from '@/components/app';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

/**
 * Proposed (whatsapp-polls): Create poll, as in WhatsApp: a question, 2 to 12 answers (a new empty box appears
 * after the last filled one) and one or several answers per person. The server checks the same limits again.
 */
export function PollDialog({
  open,
  onOpenChange,
  onSend,
}: Readonly<{
  open: boolean;
  onOpenChange(open: boolean): void;
  onSend(poll: PollInput): void;
}>) {
  const { t } = useTranslation(['inbox', 'common']);
  const id = useId();
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState(['', '']);
  const [multiple, setMultiple] = useState(true);
  useEffect(() => {
    if (!open) return;
    setQuestion('');
    setAnswers(['', '']);
    setMultiple(true);
  }, [open]);

  const change = (index: number, value: string) =>
    setAnswers((current) => {
      const next = current.map((a, i) => (i === index ? value : a));
      return next.every((a) => a.trim()) && next.length < POLL_LIMITS.options
        ? [...next, '']
        : next;
    });
  const options = answers.map((a) => a.trim()).filter(Boolean);
  const repeated = (index: number) => {
    const value = answers[index]!.trim();
    return !!value && answers.findIndex((a) => a.trim() === value) < index;
  };
  const ready =
    !!question.trim() && options.length >= 2 && new Set(options).size === options.length;

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('poll.create')}
      description={t('poll.createHint')}
      footer={
        <>
          <Button
            variant="outline"
            className="min-h-11 sm:min-h-9"
            onClick={() => onOpenChange(false)}
          >
            {t('common:actions.cancel')}
          </Button>
          <Button
            className="min-h-11 sm:min-h-9"
            disabled={!ready}
            onClick={() => onSend({ question: question.trim(), options, multiple })}
          >
            <SendHorizontal aria-hidden="true" />
            {t('poll.send')}
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60dvh] flex-col gap-4 overflow-y-auto p-1">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-q`}>{t('poll.question')}</Label>
          <Input
            id={`${id}-q`}
            value={question}
            maxLength={POLL_LIMITS.question}
            placeholder={t('poll.questionPlaceholder')}
            onChange={(e) => setQuestion(e.target.value)}
            className="min-h-11 sm:min-h-9"
          />
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium">{t('poll.answers')}</legend>
          {answers.map((answer, i) => (
            <div key={i} className="flex flex-col gap-1">
              <Input
                value={answer}
                maxLength={POLL_LIMITS.option}
                aria-label={t('poll.answer', { number: i + 1 })}
                placeholder={t('poll.answer', { number: i + 1 })}
                aria-invalid={repeated(i) || undefined}
                aria-describedby={repeated(i) ? `${id}-e${i}` : undefined}
                onChange={(e) => change(i, e.target.value)}
                className="min-h-11 sm:min-h-9"
              />
              {repeated(i) && (
                <p id={`${id}-e${i}`} className="text-xs text-danger">
                  {t('poll.sameAnswer')}
                </p>
              )}
            </div>
          ))}
        </fieldset>
        <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-3">
          <div className="min-w-0">
            <Label htmlFor={`${id}-m`}>{t('poll.multiple')}</Label>
            <p className="mt-1 text-sm text-muted-foreground">{t('poll.multipleHint')}</p>
          </div>
          <Label
            htmlFor={`${id}-m`}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
          >
            <Switch id={`${id}-m`} checked={multiple} onCheckedChange={setMultiple} />
          </Label>
        </div>
      </div>
    </ResponsiveDialog>
  );
}
